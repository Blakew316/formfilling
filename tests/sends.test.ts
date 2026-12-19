/**
 * Checking links sent for signature while the library is open: on a timer while the page is visible and a
 * send is waiting, paused while hidden, never more often than the 20-second guard.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollSends } from '../src/sign/useSends';

class Page {
  visibilityState: 'visible' | 'hidden' = 'visible';
  private fns = new Set<() => void>();
  addEventListener(_: 'visibilitychange', fn: () => void) {
    this.fns.add(fn);
  }
  removeEventListener(_: 'visibilitychange', fn: () => void) {
    this.fns.delete(fn);
  }
  set(state: 'visible' | 'hidden') {
    this.visibilityState = state;
    for (const fn of this.fns) fn();
  }
  get listeners() {
    return this.fns.size;
  }
}

describe('checking sends on a timer', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  /** A check that, like useSends' own, runs at most every 20 s and remembers when it last ran. */
  function harness() {
    let last = Date.now();
    const runs: number[] = [];
    const check = vi.fn(async () => {
      if (Date.now() - last < 20_000) return;
      last = Date.now();
      runs.push(Date.now());
    });
    const focus = () => {
      last = Date.now();
      runs.push(last);
    };
    return { check, runs, focus, last: () => last, page: new Page() };
  }

  it('checks about every 20 seconds while the page is visible', async () => {
    const h = harness();
    const stop = pollSends(h.check, h.last, h.page);
    await vi.advanceTimersByTimeAsync(65_000);
    expect(h.runs.map((t) => t - 1_000_000)).toEqual([20_000, 40_000, 60_000]);
    stop();
  });

  it('pauses while the page is hidden and goes on when it is shown', async () => {
    const h = harness();
    const stop = pollSends(h.check, h.last, h.page);
    await vi.advanceTimersByTimeAsync(5_000);
    h.page.set('hidden');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.check).not.toHaveBeenCalled();
    h.page.set('visible');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(h.runs).toHaveLength(2);
    stop();
  });

  it('waits out the 20 seconds from a check made on focus instead of running right behind it', async () => {
    const h = harness();
    const stop = pollSends(h.check, h.last, h.page);
    await vi.advanceTimersByTimeAsync(15_000);
    // The window comes back into focus 15 s in and useSends checks then.
    h.focus();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(h.runs.map((t) => t - 1_000_000)).toEqual([15_000]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.runs.map((t) => t - 1_000_000)).toEqual([15_000, 35_000]);
    stop();
  });

  it('stops for good: no timer and no listener left', async () => {
    const h = harness();
    const stop = pollSends(h.check, h.last, h.page);
    stop();
    expect(h.page.listeners).toBe(0);
    h.page.set('hidden');
    h.page.set('visible');
    await vi.advanceTimersByTimeAsync(100_000);
    expect(h.check).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
