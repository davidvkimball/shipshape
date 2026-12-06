import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSnapshot, trendOf, MAX_SNAPSHOTS, type Snapshot } from '../src/core/history.ts';
import type { ReadinessReport } from '../src/core/types.ts';

function report(at: string, score: number): ReadinessReport {
  return {
    version: { id: '1', name: '2.4', releaseDate: null, released: false },
    score,
    verdict: score >= 85 ? 'ship' : score >= 60 ? 'almost' : 'hold',
    headline: '',
    totals: { issues: 10, done: 5, inProgress: 3, todo: 2 },
    checks: [],
    generatedAt: at,
  };
}

test('one snapshot per day, latest wins, sorted by date', () => {
  let h: Snapshot[] = [];
  h = addSnapshot(h, report('2026-12-04T09:00:00Z', 40));
  h = addSnapshot(h, report('2026-12-03T09:00:00Z', 30));
  h = addSnapshot(h, report('2026-12-04T17:00:00Z', 55));
  assert.deepEqual(h.map((s) => [s.date, s.score]), [['2026-12-03', 30], ['2026-12-04', 55]]);
});

test('history is capped', () => {
  let h: Snapshot[] = [];
  for (let i = 0; i < MAX_SNAPSHOTS + 5; i++) {
    const d = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString();
    h = addSnapshot(h, report(d, i));
  }
  assert.equal(h.length, MAX_SNAPSHOTS);
  assert.equal(h[0].score, 5);
});

test('trend reads up, down and flat', () => {
  assert.equal(trendOf([]), null);
  const up = [addSnapshot([], report('2026-12-03T00:00:00Z', 38))[0], addSnapshot([], report('2026-12-06T00:00:00Z', 72))[0]];
  assert.equal(trendOf(up)!.summary, 'Up 34 points since Dec 3 (38 to 72).');
  assert.equal(trendOf([...up].reverse().map((s, i) => ({ ...s, date: up[i].date })))!.change, -34);
  assert.match(trendOf([up[0], { ...up[1], score: 38 }])!.summary, /^Flat at 38 since Dec 3/);
});
