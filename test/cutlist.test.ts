import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreRelease } from '../src/core/readiness.ts';
import { MAX_CUTS, nextRelease, planCuts } from '../src/core/cutlist.ts';
import type { ReleaseIssue, ReleaseVersion } from '../src/core/types.ts';

const now = new Date('2026-12-06T12:00:00Z');
const version: ReleaseVersion = { id: '10', name: '3.0', releaseDate: '2026-12-10', released: false };
const fresh = '2026-12-05T12:00:00Z';
const criteria = 'Acceptance criteria: the customer sees the new total on the receipt page.';
const issue = (key: string, over: Partial<ReleaseIssue> = {}): ReleaseIssue => ({
  key, summary: `Work ${key}`, type: 'Story', status: 'Done', statusCategory: 'done', priority: 'Medium',
  assignee: 'Ana', updated: fresh, descriptionText: criteria, labels: [], openBlockers: [], ...over,
});
const open = (key: string, over: Partial<ReleaseIssue> = {}) => issue(key, { status: 'In Progress', statusCategory: 'indeterminate', ...over });
const opts = { now };

test('the cut list moves the open work that holds the release back, and reaches Ship it', () => {
  const issues = [issue('A-1'), issue('A-2'), issue('A-3'), issue('A-4'), issue('A-5'), issue('A-6'), issue('A-7'), issue('A-8'), open('A-9', { priority: 'Low', assignee: null, descriptionText: 'tbd', openBlockers: ['OTHER-1'] }), open('A-10', { priority: 'Medium' })];
  const plan = planCuts(scoreRelease, version, issues, opts);
  assert.notEqual(plan.verdictBefore, 'ship');
  assert.ok(plan.cuts.length >= 1 && plan.cuts.length <= MAX_CUTS);
  assert.equal(plan.cuts[0].key, 'A-9', 'the blocked, unowned low priority issue goes first');
  assert.equal(plan.verdictAfter, 'ship');
  assert.ok(plan.cuts[0].why.length > 0);
  assert.ok(plan.scoreAfter > plan.scoreBefore);
  // Every number matches a real re-score of what is left.
  const left = issues.filter((i) => !plan.cuts.some((c) => c.key === i.key));
  assert.equal(scoreRelease(version, left, opts).score, plan.scoreAfter);
  assert.equal(plan.reachesShip, plan.verdictAfter === 'ship');
  for (let i = 1; i < plan.cuts.length; i++) assert.ok(plan.cuts[i].scoreAfter > plan.cuts[i - 1].scoreAfter, 'each cut helps');
});

test('never proposes the most urgent work, and never a blocker without the work that waits on it', () => {
  const issues = [issue('B-1'), issue('B-2'), open('B-3', { priority: 'Highest', assignee: null, openBlockers: ['OTHER-2'] }), open('B-4', { priority: 'Low' }), open('B-5', { priority: 'Medium', openBlockers: ['B-4'] })];
  const plan = planCuts(scoreRelease, version, issues, opts);
  assert.ok(!plan.cuts.some((c) => c.key === 'B-3'), 'Highest is never cut');
  const keys = plan.cuts.map((c) => c.key);
  if (keys.includes('B-4')) assert.ok(keys.indexOf('B-5') !== -1 && keys.indexOf('B-5') < keys.indexOf('B-4'), 'the blocker only goes after what it blocks');
  // A high priority cut is flagged for the user.
  const high = planCuts(scoreRelease, version, [issue('C-1'), open('C-2', { priority: 'High', assignee: null, openBlockers: ['OTHER-3'] })], opts);
  assert.equal(high.cuts[0]?.key, 'C-2');
  assert.equal(high.cuts[0]?.highPriority, true);
});

test('a blocker kept for its dependents is reported; a release already at Ship it needs no cuts', () => {
  const issues = [issue('D-1'), open('D-2', { priority: 'Highest', openBlockers: ['D-3'] }), open('D-3', { priority: 'Low', updated: '2026-10-01T00:00:00Z' })];
  const plan = planCuts(scoreRelease, version, issues, opts);
  assert.ok(!plan.cuts.some((c) => c.key === 'D-3'));
  assert.deepEqual(plan.keptForDependents, ['D-3']);
  const done = planCuts(scoreRelease, version, [issue('E-1'), issue('E-2')], opts);
  assert.equal(done.verdictBefore, 'ship');
  assert.deepEqual(done.cuts, []);
});

test('next release: the first unreleased one after this release in Jira\'s order, never a released, overdue or same-day one', () => {
  const today = '2026-12-06';
  const v = (id: string, name: string, releaseDate: string | null, released = false): ReleaseVersion => ({ id, name, releaseDate, released });
  const ordered = [v('8', '2.1', '2026-10-01'), v('9', '2.9', '2026-11-01', true), version, v('14', '3.0.1', '2026-12-10'), v('11', '3.1', '2027-01-10'), v('12', '3.2', '2027-02-01'), v('13', 'Someday', null)];
  assert.equal(nextRelease(version, ordered, today)?.name, '3.1', 'not the overdue 2.1 before it, not the same-day 3.0.1');
  const undated = v('20', '4.0', null);
  assert.equal(nextRelease(undated, [v('8', '2.1', '2026-10-01'), undated, v('21', '4.1', null), v('22', '4.2', '2027-03-01')], today)?.name, '4.1', 'undated releases follow Jira\'s order');
  assert.equal(nextRelease(version, [v('9', '2.9', '2026-11-01', true), version], today), undefined);
});

test('cuts that only pay off together are found (capped checks do not stop the search)', () => {
  const done = Array.from({ length: 13 }, (_, i) => issue(`F-${i + 1}`));
  const open12 = Array.from({ length: 12 }, (_, i) => open(`F-${i + 20}`));
  const plan = planCuts(scoreRelease, version, [...done, ...open12], opts);
  assert.notEqual(plan.verdictBefore, 'ship');
  assert.equal(plan.reachesShip, true, `ended at ${plan.verdictAfter} ${plan.scoreAfter}`);
  assert.equal(plan.improvesVerdict, true);
  assert.ok(plan.cuts.every((c) => c.why.length > 0));
});

test('when only untouchable work holds the release, the plan says the verdict would not change', () => {
  const issues = [issue('G-1'), open('G-2', { priority: 'Highest', openBlockers: ['OTHER-9'] }), ...Array.from({ length: 6 }, (_, i) => open(`G-${i + 3}`))];
  const plan = planCuts(scoreRelease, version, issues, opts);
  assert.equal(plan.verdictBefore, 'hold');
  assert.equal(plan.improvesVerdict, false);
});

test('a tiny time budget stops the search early and says so', () => {
  const issues = [issue('H-1'), ...Array.from({ length: 30 }, (_, i) => open(`H-${i + 2}`, { assignee: null }))];
  const plan = planCuts(scoreRelease, version, issues, opts, -1);
  assert.equal(plan.cutShort, true);
  assert.deepEqual(plan.cuts, []);
});
