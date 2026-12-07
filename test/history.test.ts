import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSnapshot, fitHistory, paceOf, sampleHistory, trendOf, HISTORY_BUDGET, MAX_SNAPSHOTS, type Snapshot } from '../src/core/history.ts';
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

test('sample history: four earlier days, marked sample, replaced by a real check on the same day', () => {
  const sample = sampleHistory(new Date('2026-12-06T20:00:00Z'), 10);
  assert.deepEqual(sample.map((h) => h.date), ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
  assert.ok(sample.every((h) => h.sample && h.done <= h.issues));
  let h = addSnapshot(sample, report('2026-12-06T09:00:00Z', 38));
  assert.equal(h.length, 5);
  assert.equal(h.at(-1)!.sample, undefined);
  assert.match(trendOf(h)!.summary, /^Up 24 points since Dec 2 \(14 to 38\), counting sample days\.$/);
  h = addSnapshot(h, report('2026-12-05T09:00:00Z', 30));
  assert.equal(h.find((s) => s.date === '2026-12-05')!.sample, undefined, 'a real check replaces the sample day');
  assert.equal(trendOf(addSnapshot([], report('2026-12-06T09:00:00Z', 1)).concat(addSnapshot([], report('2026-12-07T09:00:00Z', 5))))!.fromSample, false);
});

const day = (date: string, score: number, sample?: boolean): Snapshot => ({ date, at: `${date}T12:00:00.000Z`, score, verdict: 'hold', done: 1, issues: 10, ...(sample ? { sample } : {}) });

test('pace: a straight line through daily scores, compared with the release date', () => {
  const h = [day('2026-12-01', 40), day('2026-12-02', 45), day('2026-12-03', 50), day('2026-12-04', 55)];
  // 5 points a day from 55: 30 more points is 6 days, Dec 10.
  assert.equal(paceOf(h, '2026-12-08'), 'At this pace (about 5 points a day) the score reaches 85, the Ship it line, around Dec 10, 2 days after the release date (Dec 8).');
  assert.equal(paceOf(h, '2026-12-11'), 'At this pace (about 5 points a day) the score reaches 85, the Ship it line, around Dec 10, 1 day before the release date (Dec 11).');
  assert.equal(paceOf(h, '2026-12-10')?.endsWith(', on the release date.'), true);
  assert.equal(paceOf(h, null), 'At this pace (about 5 points a day) the score reaches 85, the Ship it line, around Dec 10.');
});

test('pace: nothing to say with too little history or once over the line; flat and slow are named', () => {
  assert.equal(paceOf([day('2026-12-01', 40), day('2026-12-02', 45)], null), undefined);
  assert.equal(paceOf([day('2026-12-01', 70), day('2026-12-02', 80), day('2026-12-03', 90)], null), undefined);
  assert.match(paceOf([day('2026-12-01', 50), day('2026-12-02', 48), day('2026-12-03', 50)], null) ?? '', /not climbing: it needs 35 more points/);
  // Sample days are named; a gap between checks counts as days, not as one step.
  assert.match(paceOf([day('2026-12-01', 10, true), day('2026-12-07', 13, true), day('2026-12-13', 16)], null) ?? '', /under 1 point a day, counting sample days/);
});

test('pace: two weeks by date, one kind of snapshot, honest wording', () => {
  // Old checks outside the two weeks are ignored, so this is too little history.
  assert.equal(paceOf([day('2026-09-01', 10), day('2026-10-01', 20), day('2026-12-01', 40), day('2026-12-02', 45)], null), undefined);
  // Daily-check snapshots (no Code merged check) are left out when the latest is a person's check.
  const auto = (d: string, n: number): Snapshot => ({ ...day(d, n), auto: true });
  const mixed = [auto('2026-12-01', 80), auto('2026-12-02', 80), day('2026-12-03', 60), day('2026-12-04', 62), day('2026-12-05', 64)];
  assert.match(paceOf(mixed, null) ?? '', /about 2 points a day/);
  assert.match(paceOf([day('2026-12-01', 70), day('2026-12-02', 71), day('2026-12-03', 72)], null) ?? '', /about 1 point a day\)/);
  assert.match(paceOf([day('2026-12-01', 50), day('2026-12-02', 50), day('2026-12-03', 50), day('2026-12-04', 51)], null) ?? '', /barely climbing/);
});

test('a big release\'s history stays under the storage budget: old issue keys go first, then old days', () => {
  const keys = (n: number) => Array.from({ length: 100 }, (_, i) => `BIGPROJECT-${n * 1000 + i}`);
  const risks = () => Object.fromEntries(['blockers', 'urgent-open', 'open-bugs', 'unmerged', 'unassigned', 'stale', 'acceptance'].map((c, j) => [c, keys(j)]));
  const history: Snapshot[] = Array.from({ length: MAX_SNAPSHOTS }, (_, i) => {
    const date = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    return { date, at: `${date}T10:00:00.000Z`, score: 40 + (i % 50), verdict: 'hold', done: i, issues: 120, risks: risks() };
  });
  assert.ok(JSON.stringify(history).length > 240 * 1024, 'the unfitted history is over the store limit');
  const fitted = fitHistory(history);
  assert.ok(new TextEncoder().encode(JSON.stringify(fitted)).length <= HISTORY_BUDGET);
  assert.equal(fitted.length, MAX_SNAPSHOTS, 'every day kept: dropping old keys was enough');
  assert.ok(fitted.at(-1)!.risks && fitted.at(-2)!.risks, 'recent days keep their issue keys');
  assert.equal(fitted[0].risks, undefined);
  assert.deepEqual(fitted.map((h) => h.score), history.map((h) => h.score));
  assert.ok(history[0].risks, 'input not changed');
  // A tiny budget drops whole old days, never the newest.
  const tiny = fitHistory(history, 2_000);
  assert.ok(tiny.length >= 1 && tiny.at(-1)!.date === history.at(-1)!.date);
  // Small histories come back as they are.
  assert.equal(fitHistory(history.slice(0, 2)).length, 2);
});
