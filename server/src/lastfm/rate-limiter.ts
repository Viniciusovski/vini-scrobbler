/**
 * Spaces out calls so that no more than `maxPerSecond` start in any one-second window.
 * Every outbound Last.fm request goes through one shared instance, so the whole
 * process stays within the API's rate guidance no matter how many users are active.
 */
export class RateLimiter {
  private readonly intervalMs: number;
  private nextSlot = 0;

  constructor(
    maxPerSecond: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    if (maxPerSecond <= 0) throw new RangeError('maxPerSecond must be > 0');
    this.intervalMs = Math.ceil(1000 / maxPerSecond);
  }

  async schedule<T>(task: () => Promise<T>): Promise<T> {
    const current = this.now();
    const slot = Math.max(current, this.nextSlot);
    this.nextSlot = slot + this.intervalMs;
    const wait = slot - current;
    if (wait > 0) await this.sleep(wait);
    return task();
  }

  /** Pushes every future slot back, e.g. after Last.fm answers "rate limit exceeded". */
  penalize(ms: number): void {
    this.nextSlot = Math.max(this.nextSlot, this.now() + ms);
  }
}
