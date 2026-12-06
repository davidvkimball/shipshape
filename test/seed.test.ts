// The seeding core against a small in-memory Jira: time-boxed runs that resume,
// stored progress, account id from context, and create-screen fallbacks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProgress, seedSampleRelease, type SeedJira } from '../src/core/seed.ts';
import { SAMPLE_ISSUES, SAMPLE_VERSION } from '../src/core/sample-release.ts';
import type { JiraIssue } from '../src/core/map.ts';

type Issue = { key: string; summary: string; version: string; status: string; blockers: string[]; assignee: unknown };

function memoryJira(opts: { noAssignee?: boolean; archived?: boolean; noFixVersionOnCreate?: boolean; noFixVersionEdit?: boolean } = {}) {
  const versions: { id: string; name: string; archived?: boolean }[] = opts.archived ? [{ id: '1', name: SAMPLE_VERSION.name, archived: true }] : [];
  const issues: Issue[] = [];
  const calls: string[] = [];
  const find = (key: string) => issues.find((i) => i.key === key)!;
  const jira: SeedJira = {
    project: async () => (calls.push('project'), { id: '9' }),
    myself: async () => (calls.push('myself'), { accountId: 'me' }),
    versions: async () => (calls.push('versions'), versions.map((v) => ({ ...v }))),
    issuesInVersion: async (id) => (calls.push('search'), issues.filter((i) => i.version === id).map((i) => ({ key: i.key, summary: i.summary, statusCategory: i.status }))),
    createVersion: async (body: any) => {
      calls.push('createVersion');
      const v = { id: String(100 + versions.length), name: body.name };
      versions.push(v);
      return { id: v.id };
    },
    createIssue: async (body: any) => {
      calls.push('createIssue');
      const f = body.fields;
      if (opts.noAssignee && 'assignee' in f) throw new Error('Jira could not create an issue (400): {"errors":{"assignee":"Unassigned issues not allowed"}}');
      if (opts.noFixVersionOnCreate && f.fixVersions) throw new Error('Jira could not create an issue (400): {"errors":{"fixVersions":"Field cannot be set"}}');
      const key = `T-${issues.length + 1}`;
      issues.push({ key, summary: f.summary, version: f.fixVersions?.[0]?.id ?? '', status: 'new', blockers: [], assignee: f.assignee });
      return { key };
    },
    setFixVersion: async (key, id) => {
      calls.push('setFixVersion');
      if (opts.noFixVersionEdit) throw new Error('Jira could not add an issue to the release (400): {"errors":{"fixVersions":"Field cannot be set"}}');
      find(key).version = id;
    },
    transitions: async () => (calls.push('transitions'), { transitions: [{ id: 'p', to: { statusCategory: { key: 'indeterminate' } } }, { id: 'd', to: { statusCategory: { key: 'done' } } }] }),
    transition: async (key, id) => {
      calls.push('transition');
      find(key).status = id === 'd' ? 'done' : 'indeterminate';
    },
    // Real Jira convention: the outward issue blocks the inward one.
    link: async (inward, outward) => {
      calls.push('link');
      find(inward).blockers.push(outward);
    },
    issueLinks: async (key) => ({ key, fields: { blockers: find(key).blockers } }) as unknown as JiraIssue,
    deleteLink: async () => {
      calls.push('deleteLink');
    },
  };
  return { jira, issues, versions, calls };
}

const options = (extra: object = {}) => ({
  sample: { version: SAMPLE_VERSION, issues: SAMPLE_ISSUES },
  openBlockers: (issue: JiraIssue) => (issue.fields as unknown as { blockers: string[] }).blockers,
  ...extra,
});

test('time-boxed runs make progress every call and finish with no duplicates', async () => {
  const m = memoryJira();
  const progress = emptyProgress();
  let rounds = 0;
  let r;
  do {
    // A deadline already passed: each call does exactly one step, like a very slow Jira.
    r = await seedSampleRelease(m.jira, 'T', options({ progress, deadline: Date.now() - 1, accountId: 'ctx' }));
    rounds++;
    assert.ok(rounds < 100, 'never stalls');
  } while (!r.done);
  assert.equal(m.issues.length, 10);
  assert.equal(new Set(m.issues.map((i) => i.summary)).size, 10);
  assert.equal(m.versions.length, 1);
  assert.equal(m.issues.filter((i) => i.status === 'done').length, 7);
  assert.equal(m.issues.filter((i) => i.status === 'indeterminate').length, 2);
  assert.deepEqual(find(m, 'Gift cards at checkout').blockers, [find(m, 'API: payment provider gift card endpoint').key]);
  assert.equal(m.calls.filter((c) => c === 'link').length, 1);
  assert.equal(r.made, 10);
  assert.equal(rounds, 1 + 10 + 9 + 1, 'release, ten issues, nine moves, one link');
  assert.ok(!m.calls.includes('myself'), 'the account id came from the context');
  assert.equal(m.issues.find((i) => i.summary.startsWith('Online'))!.assignee && (m.issues.find((i) => i.summary.startsWith('Online'))!.assignee as { accountId: string }).accountId, 'ctx');
});

test('without stored progress, a resume still moves an issue that was created but not moved', async () => {
  const m = memoryJira();
  const progress = emptyProgress();
  // Stop right after the first issue is created (release, then issue A).
  await seedSampleRelease(m.jira, 'T', options({ progress, deadline: Date.now() - 1 }));
  await seedSampleRelease(m.jira, 'T', options({ progress, deadline: Date.now() - 1 }));
  assert.equal(m.issues.length, 1);
  assert.equal(m.issues[0].status, 'new');
  // Progress lost (for example `pnpm seed` after a page run): the search finds A in To Do and moves it.
  const r = await seedSampleRelease(m.jira, 'T', options());
  assert.equal(r.done, true);
  assert.equal(m.issues.length, 10);
  assert.equal(m.issues[0].status, 'done');
});

test('a project that refuses the sample assignees still gets the sample, with a warning', async () => {
  const m = memoryJira({ noAssignee: true });
  const r = await seedSampleRelease(m.jira, 'T', options({ accountId: 'ctx' }));
  assert.equal(r.done, true);
  assert.equal(m.issues.length, 10);
  assert.match(r.warnings.join(' '), /default assignee/);
});

test('a create screen without Fix versions: issues are added to the release right after', async () => {
  const m = memoryJira({ noFixVersionOnCreate: true });
  const r = await seedSampleRelease(m.jira, 'T', options({ accountId: 'ctx' }));
  assert.equal(r.done, true);
  assert.equal(m.issues.length, 10);
  assert.ok(m.issues.every((i) => i.version === r.versionId));
  assert.equal(m.calls.filter((c) => c === 'setFixVersion').length, 10);
});

test('progress is saved after every step, so a run cut off mid-way loses nothing', async () => {
  const m = memoryJira();
  const saves: number[] = [];
  const r = await seedSampleRelease(m.jira, 'T', options({ onStep: async (p: { keys: object }) => void saves.push(Object.keys(p.keys).length) }));
  assert.equal(r.done, true);
  assert.equal(saves.length, 1 + 10 + 9 + 1);
  assert.equal(saves.at(-1), 10);
});

test('Fix versions off both screens: warns once per issue and still finishes', async () => {
  const m = memoryJira({ noFixVersionOnCreate: true, noFixVersionEdit: true });
  const r = await seedSampleRelease(m.jira, 'T', options());
  assert.equal(r.done, true);
  assert.equal(m.issues.length, 10);
  assert.match(r.warnings.join(' '), /add it by hand/);
  assert.deepEqual(r.progress.unplaced, []);
});

test('progress from another release is dropped, not trusted', async () => {
  const m = memoryJira();
  const stale = { versionId: '999', keys: { A: 'OLD-1' }, moved: ['A'], linked: ['F'], unplaced: ['B'] };
  const r = await seedSampleRelease(m.jira, 'T', options({ progress: stale }));
  assert.equal(r.done, true);
  assert.equal(m.issues.length, 10);
  assert.ok(!r.issueKeys.includes('OLD-1'));
  assert.deepEqual(r.progress.unplaced, []);
});

test('an archived release with the sample name is reported, not duplicated', async () => {
  const m = memoryJira({ archived: true });
  await assert.rejects(seedSampleRelease(m.jira, 'T', options()), /archived release is already called/);
  assert.equal(m.calls.filter((c) => c === 'createVersion').length, 0);
});

function find(m: ReturnType<typeof memoryJira>, summary: string) {
  return m.issues.find((i) => i.summary === summary)!;
}
