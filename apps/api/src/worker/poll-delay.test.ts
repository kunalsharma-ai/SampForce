import { describe, expect, it } from 'vitest';
import { nextPollDelay } from './worker.service';

const env = { WORKER_POLL_MS: 2000, WORKER_IDLE_POLL_MS: 10_000 };
const idle = { events: 0, executions: 0, deliveries: 0 };

describe('nextPollDelay', () => {
  it('slows down while passes find nothing, up to the idle limit', () => {
    const waits: number[] = [];
    let d = env.WORKER_POLL_MS;
    for (let i = 0; i < 5; i++) waits.push((d = nextPollDelay(d, idle, env)));
    expect(waits).toEqual([4000, 8000, 10_000, 10_000, 10_000]);
  });

  it('goes back to the normal pace as soon as a pass does work', () => {
    expect(nextPollDelay(10_000, { ...idle, events: 3 }, env)).toBe(2000);
  });

  it('polls at one pace when the idle limit is not above the normal one', () => {
    expect(nextPollDelay(500, idle, { WORKER_POLL_MS: 500, WORKER_IDLE_POLL_MS: 500 })).toBe(500);
    expect(nextPollDelay(2000, idle, { WORKER_POLL_MS: 2000, WORKER_IDLE_POLL_MS: 100 })).toBe(2000);
  });
});
