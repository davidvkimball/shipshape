import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesSince, diffRisks, riskKeys, sessionChanges, MAX_KEYS } from '../src/core/history.ts';
import type { Snapshot } from '../src/core/history.ts';
import type { CheckResult, ReadinessReport } from '../src/core/types.ts';

function check(id: string, level: CheckResult['level'], issueKeys: string[] = [], title = id): CheckResult {
  return { id, title, level, detail: '', issueKeys, penalty: 0 };
}
function report(score: number, checks: CheckResult[], at = '2026-12-06T10:00:00Z'): ReadinessReport {
  return { version: { id: '1', name: '2.4', releaseDate: null, released: false }, score, verdict: 'hold', headline: '', totals: { issues: 5, done: 2, inProgress: 2, todo: 1 }, checks, generatedAt: at };
}
const snap = (date: string, score: number, risks?: Record<string, string[]>, extra: Partial<Snapshot> = {}): Snapshot => ({ date, at: `${date}T10:00:00Z`, score, verdict: 'hold', done: 1, issues: 5, risks, ...extra });

test('riskKeys keeps compared checks only; a skipped check is left out, a pass is empty', () => {
  const r = riskKeys(report(40, [check('blockers', 'fail', ['A-1']), check('unfinished', 'warn', ['A-1', 'A-2']), check('unmerged', 'skip'), check('stale', 'pass')]));
  assert.deepEqual(r, { blockers: ['A-1'], stale: [] });
});

test('changesSince names cleared and new risks against the last real check on an earlier day', () => {
  const history = [
    snap('2026-12-03', 20, { blockers: ['A-9'] }),
    snap('2026-12-05', 30, { blockers: ['A-1'], unassigned: ['A-2'], unmerged: ['A-3'] }),
    snap('2026-12-06', 31, { blockers: [] }), // today: ignored as "before"
  ];
  const now = report(45, [check('blockers', 'pass', [], 'Blocked work'), check('unassigned', 'warn', ['A-4'], 'Owners'), check('unmerged', 'skip')]);
  const c = changesSince(history, now)!;
  assert.equal(c.since, '2026-12-05');
  assert.equal(c.scoreChange, 15);
  assert.deepEqual(c.cleared, [{ key: 'A-1', check: 'Blocked work' }, { key: 'A-2', check: 'Owners' }]);
  assert.deepEqual(c.added, [{ key: 'A-4', check: 'Owners' }]);
  assert.equal(c.summary, 'Since Dec 5: score up 15; cleared A-1 (Blocked work), A-2 (Owners); new A-4 (Owners).');
});

test('changesSince ignores sample days and snapshots without risk data', () => {
  assert.equal(changesSince([snap('2026-12-05', 30, { blockers: ['A-1'] }, { sample: true }), snap('2026-12-04', 25)], report(40, [])), null);
  const flat = changesSince([snap('2026-12-05', 40, { stale: [] })], report(40, [check('stale', 'pass')]))!;
  assert.equal(flat.summary, 'Since Dec 5: score unchanged; no risks came or went.');
});

test('changesSince never compares with the app\'s daily snapshots, cut-short lists, or a check under 12 hours old', () => {
  const now = report(40, [check('blockers', 'fail', ['A-1'])], '2026-12-06T02:00:00Z');
  assert.equal(changesSince([snap('2026-12-05', 50, { blockers: [] }, { auto: true })], now), null, 'auto');
  assert.equal(changesSince([snap('2026-12-05', 50, { blockers: [] }, { at: '2026-12-05T23:50:00Z' })], now), null, 'minutes ago, across midnight UTC');
  const many = Array.from({ length: MAX_KEYS }, (_, i) => `A-${i + 100}`);
  const c = changesSince([snap('2026-12-04', 50, { blockers: many })], now)!;
  assert.deepEqual([c.cleared, c.added], [[], []], 'a cut-short list is not compared');
});

test('diffRisks: cleared and new keys per compared check; missing or cut-short checks are skipped', () => {
  const now = report(50, [check('blockers', 'pass', [], 'Blocked work'), check('unassigned', 'warn', ['A-2', 'A-4'], 'Owners'), check('unmerged', 'skip'), check('stale', 'warn', ['A-5'], 'Stale work'), check('unfinished', 'warn', ['A-9'])]);
  const big = Array.from({ length: MAX_KEYS }, (_, i) => `B-${i}`);
  const d = diffRisks({ blockers: ['A-1'], unassigned: ['A-2'], unmerged: ['A-3'], stale: big }, now);
  assert.deepEqual(d.cleared, [{ key: 'A-1', check: 'Blocked work' }]);
  assert.deepEqual(d.added, [{ key: 'A-4', check: 'Owners' }]);
  assert.deepEqual(diffRisks({}, now), { cleared: [], added: [] });
});

test('sessionChanges compares two checks of the same release in one session', () => {
  const before = report(30, [check('blockers', 'fail', ['A-1'], 'Blocked work'), check('unassigned', 'warn', ['A-2'], 'Owners')], '2026-12-06T10:00:00Z');
  const after = report(45, [check('blockers', 'pass', [], 'Blocked work'), check('unassigned', 'warn', ['A-2'], 'Owners')], '2026-12-06T10:20:00Z');
  assert.equal(sessionChanges(before, after, '10:00'), 'Since your check at 10:00: score up 15; cleared A-1 (Blocked work).');
  assert.equal(sessionChanges(after, after, '10:20'), 'Since your check at 10:20: score unchanged; no risks came or went.');
  const other = { ...after, version: { ...after.version, id: '2' } };
  assert.equal(sessionChanges(before, other, '10:00'), null);
});
