import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreRelease, hasAcceptanceCriteria } from '../src/core/readiness.ts';
import { buildReleaseNotes, cleanSummary } from '../src/core/notes.ts';
import { adfToText, mapIssue, pickVersion } from '../src/core/map.ts';
import type { ReleaseIssue, ReleaseVersion } from '../src/core/types.ts';

const NOW = new Date('2026-12-10T12:00:00Z');
const version: ReleaseVersion = { id: '10001', name: '2.4', releaseDate: '2026-12-20', released: false };

function issue(over: Partial<ReleaseIssue> & { key: string }): ReleaseIssue {
  return {
    summary: 'Something',
    type: 'Task',
    status: 'Done',
    statusCategory: 'done',
    priority: 'Medium',
    assignee: 'Ana',
    updated: '2026-12-09T10:00:00Z',
    descriptionText: 'Acceptance criteria: the thing works on every browser we support.',
    labels: [],
    openBlockers: [],
    ...over,
  };
}

test('a fully done release ships with a perfect score', () => {
  const r = scoreRelease(version, [issue({ key: 'S-1' }), issue({ key: 'S-2', type: 'Story' })], { now: NOW });
  assert.equal(r.score, 100);
  assert.equal(r.verdict, 'ship');
  assert.ok(r.checks.every((c) => c.level === 'pass'));
  assert.match(r.headline, /Every check passed/);
});

test('blocked work forces a hold', () => {
  const r = scoreRelease(
    version,
    [issue({ key: 'S-1' }), issue({ key: 'S-2', statusCategory: 'indeterminate', status: 'In Progress', openBlockers: ['S-9'] })],
    { now: NOW },
  );
  assert.equal(r.verdict, 'hold');
  const blockers = r.checks.find((c) => c.id === 'blockers')!;
  assert.equal(blockers.level, 'fail');
  assert.deepEqual(blockers.issueKeys, ['S-2']);
});

test('stale, unowned and open bugs lower the score', () => {
  const r = scoreRelease(
    version,
    [
      issue({ key: 'S-1' }),
      issue({ key: 'S-2', type: 'Bug', statusCategory: 'new', assignee: null, updated: '2026-11-01T00:00:00Z' }),
    ],
    { now: NOW },
  );
  const ids = r.checks.filter((c) => c.level !== 'pass').map((c) => c.id).sort();
  assert.deepEqual(ids, ['open-bugs', 'stale', 'unassigned', 'unfinished']);
  assert.ok(r.score < 100 && r.score >= 60);
  assert.equal(r.totals.todo, 1);
});

test('past release date with open work fails the schedule check', () => {
  const late = { ...version, releaseDate: '2026-12-01' };
  const r = scoreRelease(late, [issue({ key: 'S-1', statusCategory: 'indeterminate' })], { now: NOW });
  assert.equal(r.checks.find((c) => c.id === 'schedule')!.level, 'fail');
});

test('empty release is flagged', () => {
  const r = scoreRelease(version, [], { now: NOW });
  assert.equal(r.checks.find((c) => c.id === 'empty')!.level, 'warn');
  assert.equal(r.score, 80);
});

test('acceptance criteria detection', () => {
  assert.equal(hasAcceptanceCriteria(''), false);
  assert.equal(hasAcceptanceCriteria('do it'), false);
  assert.equal(hasAcceptanceCriteria('AC: works'), true);
  assert.equal(hasAcceptanceCriteria('Given a user, when they log in, then they see the dashboard'), true);
  // Length alone is not enough: a long description with nothing testable fails.
  assert.equal(hasAcceptanceCriteria('We talked about this in the planning meeting and everyone agreed it is a good idea.'), false);
  // A checklist of two or more items passes (Jira lists and task lists arrive with markers from adfToText).
  assert.equal(hasAcceptanceCriteria('- slot shows on the kitchen ticket\n- full slots are hidden\n'), true);
  assert.equal(hasAcceptanceCriteria('- [ ] receipt shows points earned\n- [ ] receipt shows the balance\n'), true);
  assert.equal(hasAcceptanceCriteria('- just one item here\n'), false);
  // So does a sentence that says what must be true.
  assert.equal(hasAcceptanceCriteria('Done when a customer can pick a pickup slot and the kitchen sees it.'), true);
});

test('stories without acceptance criteria are listed', () => {
  const r = scoreRelease(version, [issue({ key: 'S-1', type: 'Story', descriptionText: 'tbd' })], { now: NOW });
  assert.deepEqual(r.checks.find((c) => c.id === 'acceptance')!.issueKeys, ['S-1']);
});

test('cleanSummary strips tags and fix verbs', () => {
  assert.equal(cleanSummary('[FE] Fix: login crash on Safari.', true), 'Login crash on Safari');
  assert.equal(cleanSummary('API: add CSV export to reports', false), 'Add CSV export to reports');
  assert.equal(cleanSummary('(ui) dark mode toggle', false), 'Dark mode toggle');
});

test('release notes group done issues and skip internal work', () => {
  const notes = buildReleaseNotes(version, [
    issue({ key: 'S-1', type: 'Story', summary: 'Export invoices as PDF' }),
    issue({ key: 'S-2', type: 'Bug', summary: 'Fix totals rounding' }),
    issue({ key: 'S-3', type: 'Task', summary: 'Faster search' }),
    issue({ key: 'S-4', type: 'Task', summary: 'Bump deps', labels: ['chore'] }),
    issue({ key: 'S-5', type: 'Story', summary: 'Not done yet', statusCategory: 'indeterminate' }),
  ]);
  assert.deepEqual(notes.sections.map((s) => s.title), ['New', 'Improved', 'Fixed']);
  assert.deepEqual(notes.skipped, ['S-4']);
  assert.match(notes.markdown, /- Export invoices as PDF \(S-1\)/);
  assert.match(notes.markdown, /- Totals rounding \(S-2\)/);
  assert.doesNotMatch(notes.markdown, /S-5/);
});

test('adfToText flattens Atlassian Document Format', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Acceptance criteria' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'works' }] }] }] },
    ],
  };
  assert.equal(adfToText(adf), 'Acceptance criteria\n- works\n\n');
});

test('mapIssue finds open blockers from issue links', () => {
  const mapped = mapIssue({
    key: 'S-2',
    fields: {
      summary: 'Checkout',
      status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      issuelinks: [
        { type: { inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'S-9', fields: { status: { statusCategory: { key: 'new' } } } } },
        { type: { inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'S-8', fields: { status: { statusCategory: { key: 'done' } } } } },
        { type: { inward: 'is blocked by', outward: 'blocks' }, outwardIssue: { key: 'S-7' } },
      ],
    },
  });
  assert.deepEqual(mapped.openBlockers, ['S-9']);
  assert.equal(mapped.statusCategory, 'indeterminate');
});

test('pickVersion prefers names, then the next unreleased version', () => {
  const versions: ReleaseVersion[] = [
    { id: '1', name: '2.2', releaseDate: '2026-10-01', released: true },
    { id: '2', name: '2.4', releaseDate: '2026-12-20', released: false },
    { id: '3', name: '2.3', releaseDate: '2026-12-12', released: false },
  ];
  assert.equal(pickVersion(versions)!.name, '2.3');
  assert.equal(pickVersion(versions, '2.4')!.id, '2');
  assert.equal(pickVersion(versions, 'nope'), undefined);
});

test('pickVersion ranks a name that starts with the query above a partial match', () => {
  const versions: ReleaseVersion[] = [
    { id: '10', name: '12.0', releaseDate: '2026-11-01', released: false },
    { id: '11', name: '2.4 Spring Menu', releaseDate: '2026-12-20', released: false },
    { id: '12', name: '20.1', releaseDate: '2027-01-10', released: false },
    { id: '13', name: 'Holiday hotfix', releaseDate: '2026-12-15', released: true },
    { id: '14', name: 'Holiday menu', releaseDate: '2026-12-24', released: false },
  ];
  assert.equal(pickVersion(versions, '2')!.id, '11'); // not 12.0 or 20.1
  assert.equal(pickVersion(versions, '2.4')!.id, '11');
  assert.equal(pickVersion(versions, 'spring menu')!.id, '11');
  assert.equal(pickVersion(versions, 'menu')!.id, '11'); // whole word; both unreleased, first listed
  assert.equal(pickVersion(versions, 'holiday')!.id, '14'); // unreleased before released
  assert.equal(pickVersion(versions, '0.1')!.id, '12'); // partial match still works
  assert.equal(pickVersion(versions, '2.4 (spring'), undefined); // regex characters are safe
});

test('checks are ordered fail first and the headline names blockers', () => {
  const r = scoreRelease(
    version,
    [
      issue({ key: 'S-1', priority: 'Highest', statusCategory: 'indeterminate' }),
      issue({ key: 'S-2', priority: 'High', statusCategory: 'indeterminate', openBlockers: ['S-1'] }),
    ],
    { now: NOW },
  );
  assert.equal(r.checks[0].id, 'blockers');
  assert.match(r.headline, /^Hold the release\. 1 issue is still blocked/);
  const levels = r.checks.map((c) => c.level);
  assert.deepEqual(levels, [...levels].sort((a, b) => ['fail', 'warn', 'pass'].indexOf(a) - ['fail', 'warn', 'pass'].indexOf(b)));
});

test('notes say planned for unreleased versions', () => {
  assert.match(buildReleaseNotes(version, []).markdown, /Planned for 2026-12-20/);
  assert.match(buildReleaseNotes({ ...version, released: true }, []).markdown, /Released 2026-12-20/);
});

test('issueRole explains one issue in the context of its release', async () => {
  const { issueRole } = await import('../src/core/readiness.ts');
  const r = scoreRelease(
    version,
    [
      issue({ key: 'S-1' }),
      issue({ key: 'S-2', priority: 'High', statusCategory: 'indeterminate', openBlockers: ['S-3'], assignee: null }),
      issue({ key: 'S-3', type: 'Bug', statusCategory: 'new' }),
    ],
    { now: NOW },
  );
  assert.equal(issueRole(r, 'S-1').summary, 'This issue is not holding up 2.4.');
  assert.match(issueRole(r, 'S-2').summary, /blocked by S-3, and it is holding up 2\.4/);
  // The issue doing the blocking says so, even though no check lists it.
  const s3 = issueRole(r, 'S-3');
  assert.deepEqual(s3.blocks, ['S-2']);
  assert.match(s3.summary, /^This issue blocks S-2 in 2\.4; finishing it unblocks the release\./);
  assert.equal(s3.problems[0].id, 'blocking');
  assert.deepEqual(issueRole(r, 'S-2').problems.map((p) => p.id), ['blockers', 'urgent-open', 'unassigned']);
  assert.equal(issueRole(r, 'S-3').summary, 'This issue blocks S-2 in 2.4; finishing it unblocks the release. Also on the risk list for 2.4: open bugs.');
});

test('config changes stale threshold, acceptance check and skipped labels', async () => {
  const { normalizeConfig, DEFAULT_CONFIG } = await import('../src/core/config.ts');
  const cfg = normalizeConfig({ staleDays: '3', skipLabels: ' Internal, ops ,bad label!,', requireAcceptanceCriteria: false });
  assert.deepEqual(cfg, { staleDays: 3, skipLabels: ['internal', 'ops'], requireAcceptanceCriteria: false });
  assert.deepEqual(normalizeConfig(null), DEFAULT_CONFIG);
  assert.equal(normalizeConfig({ staleDays: -5 }).staleDays, 14);
  assert.equal(normalizeConfig({ staleDays: 9999 }).staleDays, 365);

  const issues = [
    issue({ key: 'S-1', type: 'Story', descriptionText: '', statusCategory: 'indeterminate', updated: '2026-12-05T00:00:00Z' }),
    issue({ key: 'S-2', labels: ['ops'] }),
  ];
  const strict = scoreRelease(version, issues, { now: NOW });
  const relaxed = scoreRelease(version, issues, { now: NOW, config: cfg });
  assert.ok(strict.checks.some((c) => c.id === 'acceptance'));
  assert.ok(!relaxed.checks.some((c) => c.id === 'acceptance'));
  assert.equal(strict.checks.find((c) => c.id === 'stale')!.level, 'pass');
  assert.deepEqual(relaxed.checks.find((c) => c.id === 'stale')!.issueKeys, ['S-1']);
  assert.deepEqual(buildReleaseNotes(version, issues, cfg.skipLabels).skipped, ['S-2']);
});

test('inline defaults in core match DEFAULT_CONFIG', async () => {
  const { DEFAULT_CONFIG } = await import('../src/core/config.ts');
  const { SKIP_LABELS } = await import('../src/core/notes.ts');
  assert.deepEqual([...SKIP_LABELS].sort(), [...DEFAULT_CONFIG.skipLabels].sort());
  const old = issue({ key: 'S-1', statusCategory: 'new', updated: new Date(NOW.getTime() - DEFAULT_CONFIG.staleDays * 86_400_000).toISOString() });
  assert.deepEqual(scoreRelease(version, [old], { now: NOW }).checks.find((c) => c.id === 'stale')!.issueKeys, ['S-1']);
});

test('cleanSummary leaves real words and acronyms alone', () => {
  assert.equal(cleanSummary('Fixture loading slow', true), 'Fixture loading slow');
  assert.equal(cleanSummary('Resolver crashes on save', true), 'Resolver crashes on save');
  assert.equal(cleanSummary('Bugs in CSV export', true), 'Bugs in CSV export');
  assert.equal(cleanSummary('Fixed-price orders round wrong', true), 'Fixed-price orders round wrong');
  assert.equal(cleanSummary('HTTPS-only cookies', false), 'HTTPS-only cookies');
  assert.equal(cleanSummary('CSV-export adds header', false), 'CSV-export adds header');
  assert.equal(cleanSummary('[BE] API returns 500', true), 'API returns 500');
  assert.equal(cleanSummary('SSO login loops', true), 'SSO login loops');
  assert.equal(cleanSummary('UI - dark mode', false), 'Dark mode');
  assert.equal(cleanSummary('Bugfix: totals', true), 'Totals');
});

test('schedule wording for released, today and past due but done', () => {
  const at = (releaseDate: string, released = false) =>
    scoreRelease({ ...version, releaseDate, released }, [issue({ key: 'S-1' })], { now: NOW }).checks.find((c) => c.id === 'schedule')!.detail;
  assert.equal(at('2026-11-01', true), 'Released on 2026-11-01.');
  assert.equal(at('2026-11-01'), 'Release date 2026-11-01 has passed, but all work is done.');
  assert.equal(at('2026-12-11'), 'Release date 2026-12-11, 1 day away.');
  assert.equal(at('2026-12-10'), 'Release date 2026-12-10 is today.');
});

test('code merged check uses Teamwork Graph PR statuses, and is skipped without them', async () => {
  const { unmergedDoneIssues } = await import('../src/core/readiness.ts');
  const issues = [
    issue({ key: 'S-1' }),
    issue({ key: 'S-2' }),
    issue({ key: 'S-3' }),
    issue({ key: 'S-4', statusCategory: 'indeterminate' }),
    issue({ key: 'S-5' }),
  ];
  const prs = new Map([
    ['S-1', ['MERGED']],
    ['S-2', ['OPEN']],
    ['S-3', ['DECLINED', 'MERGED']],
    ['S-4', ['OPEN']],
    ['S-5', ['draft']],
  ]);
  assert.deepEqual(unmergedDoneIssues(issues, prs), ['S-2', 'S-5']);
  const withGraph = scoreRelease(version, issues, { now: NOW, pullRequests: prs });
  const check = withGraph.checks.find((c) => c.id === 'unmerged')!;
  assert.equal(check.level, 'fail');
  assert.deepEqual(check.issueKeys, ['S-2', 'S-5']);
  const without = scoreRelease(version, issues, { now: NOW });
  assert.equal(without.checks.find((c) => c.id === 'unmerged'), undefined);
  // Issues with no linked PRs are never penalised.
  assert.deepEqual(unmergedDoneIssues([issue({ key: 'S-9' })], new Map()), []);
});

test('code check skip reason depends on whether anything is done', async () => {
  const { codeCheckSkipReason } = await import('../src/core/readiness.ts');
  const base = { summary: 's', type: 'Story', status: 'x', priority: 'Medium', assignee: null, updated: new Date().toISOString(), descriptionText: '', labels: [], openBlockers: [] };
  assert.match(codeCheckSkipReason([{ ...base, key: 'A-1', statusCategory: 'new' }]), /until an issue/);
  assert.match(codeCheckSkipReason([{ ...base, key: 'A-1', statusCategory: 'done' }]), /no pull request data came back/);
});

test('issue links are relative, encoded and only for real issue keys', async () => {
  const { issueUrl, searchUrl } = await import('../src/core/links.ts');
  assert.equal(issueUrl('SHIP-12'), '/browse/SHIP-12');
  assert.equal(issueUrl('ship-12'), undefined);
  assert.equal(issueUrl('SHIP-12" onclick'), undefined);
  assert.equal(searchUrl(['SHIP-2', 'SHIP-3', 'SHIP-2', 'bad key']), `/issues/?jql=${encodeURIComponent('key in (SHIP-2, SHIP-3) ORDER BY priority DESC')}`);
  assert.equal(searchUrl(['nope']), undefined);
});

test('nudge plan: only actionable checks, one comment per issue, capped at 10', async () => {
  const { planNudges, MAX_NUDGES } = await import('../src/core/nudge.ts');
  const version = { id: '1', name: '3.0', releaseDate: null, released: false };
  const mk = (n: number, extra: Partial<ReleaseIssue> = {}): ReleaseIssue => ({ key: `X-${n}`, summary: 's', type: 'Task', status: 'Open', statusCategory: 'new', priority: 'Medium', assignee: null, updated: new Date().toISOString(), descriptionText: 'x'.repeat(50), labels: [], openBlockers: [], ...extra });
  const many = Array.from({ length: 14 }, (_, i) => mk(i + 1));
  const plan = planNudges(scoreRelease(version, many));
  assert.equal(plan.nudges.length, MAX_NUDGES);
  assert.equal(plan.more, 4);
  assert.match(plan.nudges[0].text, /nobody is assigned/);
  const fine = planNudges(scoreRelease(version, [mk(1, { assignee: 'Ana', statusCategory: 'done' })]));
  assert.equal(fine.nudges.length, 0);
});

test('search link is left out for very long key lists', async () => {
  const { searchUrl, MAX_SEARCH_KEYS } = await import('../src/core/links.ts');
  const keys = Array.from({ length: MAX_SEARCH_KEYS + 1 }, (_, i) => `SHIP-${i + 1}`);
  assert.equal(searchUrl(keys), undefined);
  assert.ok(searchUrl(keys.slice(0, MAX_SEARCH_KEYS)));
});

test('fastest path: blocked work first (it holds the release at any score), then the biggest points', async () => {
  const { fastestPath, pathSummary } = await import('../src/core/readiness.ts');
  const r = scoreRelease(
    version,
    [
      issue({ key: 'S-1' }),
      issue({ key: 'S-2', priority: 'High', statusCategory: 'indeterminate', openBlockers: ['S-3'] }),
      issue({ key: 'S-3', statusCategory: 'indeterminate' }),
    ],
    { now: NOW },
  );
  assert.equal(r.verdict, 'hold');
  const path = fastestPath(r);
  assert.equal(path.nextVerdict!.steps[0].title, 'Finish the blocking work');
  assert.deepEqual(path.nextVerdict!.steps[0].issueKeys, ['S-3'], 'the step names the blocker to finish, not the blocked issue');
  assert.notEqual(path.nextVerdict!.target, 'hold');
  if (path.shipIt) assert.ok(path.shipIt.scoreAfter >= 85);
  assert.match(pathSummary(path)!, /finish the blocking work \(S-3, \+15\)/);
  // Details carry owners and blockers for the agent; the blocker is listed even though no check names it.
  assert.deepEqual(r.details!['S-2'].blockedBy, ['S-3']);
  assert.deepEqual(r.blocking, { 'S-3': ['S-2'] });
  assert.ok(r.details!['S-3']);
  // A release with nothing to fix has no path.
  assert.equal(pathSummary(fastestPath(scoreRelease(version, [issue({ key: 'S-1' })], { now: NOW }))), undefined);
});

test('nudges @mention the assignee when Jira gives an account id', async () => {
  const { planNudges } = await import('../src/core/nudge.ts');
  const r = scoreRelease(version, [issue({ key: 'S-1', priority: 'High', statusCategory: 'indeterminate', assignee: 'Ana', assigneeId: 'acc-1' }), issue({ key: 'S-2', priority: 'High', statusCategory: 'new', assignee: null })], { now: NOW });
  const { nudges } = planNudges(r);
  assert.deepEqual(nudges.find((n) => n.key === 'S-1')!.mention, { accountId: 'acc-1', name: 'Ana' });
  assert.equal(nudges.find((n) => n.key === 'S-2')!.mention, undefined);
});

test('fastest path: nothing when already Ship it; Ship it fixes failures before warnings; open work is one last step', async () => {
  const { fastestPath, pathSummary } = await import('../src/core/readiness.ts');
  const ship = scoreRelease(version, [issue({ key: 'S-1' }), issue({ key: 'S-2', statusCategory: 'indeterminate', status: 'In Progress', assignee: null })], { now: NOW });
  assert.equal(ship.verdict, 'ship');
  assert.deepEqual(fastestPath(ship), {});
  assert.equal(pathSummary(fastestPath(ship)), undefined);

  // Two failing checks with few points and a warning with more: Ship it needs the failures fixed, not the warning.
  const r = scoreRelease(
    version,
    [
      issue({ key: 'S-1' }),
      issue({ key: 'S-2', priority: 'High', statusCategory: 'indeterminate', status: 'In Progress' }),
      issue({ key: 'S-3', priority: 'High', statusCategory: 'indeterminate', status: 'In Progress' }),
      issue({ key: 'S-4', type: 'Bug', statusCategory: 'new', status: 'To Do' }),
    ],
    { now: NOW },
  );
  const path = fastestPath(r);
  if (path.shipIt) {
    const titles = path.shipIt.steps.map((s) => s.title);
    const firstWarn = r.checks.find((c) => c.level === 'warn' && titles.includes(c.title));
    const lastFail = [...r.checks].reverse().find((c) => c.level === 'fail' && titles.includes(c.title));
    if (firstWarn && lastFail) assert.ok(titles.indexOf(lastFail.title) < titles.indexOf(firstWarn.title), 'failures first');
  }
  for (const p of [path.nextVerdict, path.shipIt]) {
    if (!p) continue;
    const steps = p.steps.map((s) => s.title);
    assert.ok(!steps.includes('Unfinished work') && !steps.includes('Schedule'), 'all-open-work checks are folded into one last step');
  }
});

test('details: blocked and blocking issues survive the 40 issue cap; done work is never "waiting on"', async () => {
  const { issueRole } = await import('../src/core/readiness.ts');
  const many = Array.from({ length: 45 }, (_, n) => issue({ key: `M-${n + 1}`, statusCategory: 'new', status: 'To Do' }));
  const r = scoreRelease(version, [...many, issue({ key: 'M-99', statusCategory: 'indeterminate', openBlockers: ['M-98'] }), issue({ key: 'M-98', statusCategory: 'indeterminate' }), issue({ key: 'M-97', openBlockers: ['M-98'] })], { now: NOW });
  assert.ok(Object.keys(r.details!).length <= 40);
  assert.deepEqual(r.details!['M-99'].blockedBy, ['M-98']);
  assert.ok(r.details!['M-98']);
  assert.match(issueRole(r, 'M-99').summary, /blocked by M-98/);
  assert.equal(r.details!['M-97']?.blockedBy.length ?? 0, 0);
});

test('"How the score works" is built from the same points the scorer uses', async () => {
  const { POINTS, scoreRules } = await import('../src/core/readiness.ts');
  const rules = scoreRules().join('\n');
  assert.match(rules, new RegExp(`Blocked work: ${POINTS.blockers.perIssue} points per issue, at most ${POINTS.blockers.cap}`));
  // One blocked issue costs exactly what the rules say (plus nothing else in this release).
  const r = scoreRelease(version, [issue({ key: 'S-1' }), issue({ key: 'S-2', statusCategory: 'indeterminate', status: 'In Progress', openBlockers: ['X-1'] })], { now: NOW });
  const blocked = r.checks.find((c) => c.id === 'blockers')!;
  assert.equal(blocked.penalty, POINTS.blockers.perIssue);
});
