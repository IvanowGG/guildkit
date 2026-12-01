import type { Logger } from '../../lib/logger.js';
import type { TimerScheduler } from '../../lib/scheduler.js';
import type { Poll, PollRepository } from './polls.js';

/** Called after a poll closes so the Discord message can show final results. */
export type PollClosedHook = (poll: Poll, counts: number[]) => Promise<void>;

/** Keeps a close timer for every open poll, including across restarts. */
export class PollService {
  private onClosed: PollClosedHook = async () => {};

  constructor(
    readonly repo: PollRepository,
    private readonly scheduler: TimerScheduler,
    private readonly logger: Logger,
  ) {}

  setClosedHook(hook: PollClosedHook): void {
    this.onClosed = hook;
  }

  schedule(poll: Poll): void {
    this.scheduler.schedule(`poll:${poll.id}`, poll.endsAt, async () => {
      await this.close(poll.id);
    });
  }

  restore(): number {
    const open = this.repo.open();
    for (const poll of open) this.schedule(poll);
    return open.length;
  }

  /** Close a poll (timer or "End poll" button). Returns false if it was already closed. */
  async close(id: number): Promise<boolean> {
    this.scheduler.cancel(`poll:${id}`);
    if (!this.repo.close(id)) return false;
    const poll = this.repo.get(id)!;
    try {
      await this.onClosed(poll, this.repo.tally(poll));
    } catch (error) {
      this.logger.warn(`Could not update message for closed poll #${id}`, error);
    }
    return true;
  }
}
