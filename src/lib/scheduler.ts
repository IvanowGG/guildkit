/** setTimeout's delay is a signed 32-bit int; longer delays fire immediately, so we hop in chunks. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

type Task = () => void | Promise<void>;

/**
 * Keyed one-shot timers that survive arbitrary delays. Used to fire reminders and close polls.
 * Scheduling the same key again replaces the previous timer.
 */
export class TimerScheduler {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly onError: (key: string, error: unknown) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  schedule(key: string, at: number, task: Task): void {
    this.cancel(key);
    const delay = Math.max(0, at - this.now());
    if (delay > MAX_TIMER_DELAY_MS) {
      const hop = setTimeout(() => this.schedule(key, at, task), MAX_TIMER_DELAY_MS);
      hop.unref?.();
      this.timers.set(key, hop);
      return;
    }
    const timer = setTimeout(() => {
      this.timers.delete(key);
      Promise.resolve()
        .then(task)
        .catch((error: unknown) => this.onError(key, error));
    }, delay);
    this.timers.set(key, timer);
  }

  cancel(key: string): boolean {
    const timer = this.timers.get(key);
    if (!timer) return false;
    clearTimeout(timer);
    this.timers.delete(key);
    return true;
  }

  has(key: string): boolean {
    return this.timers.has(key);
  }

  get size(): number {
    return this.timers.size;
  }

  /** Cancel everything (graceful shutdown). */
  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}
