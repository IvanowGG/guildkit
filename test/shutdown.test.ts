import { describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../src/lib/logger.js';
import { createShutdown } from '../src/lib/shutdown.js';

function deps(disconnect: () => Promise<void> = async () => {}) {
  const order: string[] = [];
  return {
    order,
    logger: silentLogger,
    stopTimers: vi.fn(() => void order.push('timers')),
    disconnect: vi.fn(async () => {
      order.push('disconnect');
      await disconnect();
    }),
    closeDatabase: vi.fn(() => void order.push('db')),
    exit: vi.fn((code: number) => void order.push(`exit ${code}`)),
  };
}

describe('createShutdown', () => {
  it('stops timers, disconnects, closes the DB and exits 0, in that order', async () => {
    const d = deps();
    await createShutdown(d)('SIGTERM');
    expect(d.order).toEqual(['timers', 'disconnect', 'db', 'exit 0']);
  });

  it('runs only once even if signals arrive twice', async () => {
    const d = deps();
    const shutdown = createShutdown(d);
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(d.disconnect).toHaveBeenCalledOnce();
    expect(d.exit).toHaveBeenCalledOnce();
  });

  it('still closes the database when disconnecting fails, and exits 1', async () => {
    const d = deps(async () => {
      throw new Error('socket hang up');
    });
    await createShutdown(d)('SIGTERM');
    expect(d.closeDatabase).toHaveBeenCalledOnce();
    expect(d.exit).toHaveBeenCalledWith(1);
  });
});
