// Integration test: bundle the real Forge backend with esbuild, swap the
// Forge SDK for fakes (test/fakes), and drive the actual handlers against an
// in-memory Jira, Confluence and Teamwork Graph.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const out = `${root}.test-out/backend.cjs`;
mkdirSync(`${root}.test-out`, { recursive: true });

const day = 86_400_000;
const iso = (d: number) => new Date(Date.now() - d * day).toISOString();
const releaseDate = new Date(Date.now() + 10 * day).toISOString().slice(0, 10);
const issues = [
  { id: '1', key: 'SHIP-1', fields: { summary: 'Export invoices as PDF', issuetype: { name: 'Story' }, status: { name: 'Done', statusCategory: { key: 'done' } }, priority: { name: 'High' }, assignee: { displayName: 'Ana' }, updated: iso(1), description: 'Acceptance criteria: a PDF downloads with every line item.', labels: [], issuelinks: [] } },
  { id: '2', key: 'SHIP-2', fields: { summary: 'Gift cards at checkout', issuetype: { name: 'Story' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, priority: { name: 'High' }, assignee: null, updated: iso(2), description: 'tbd', labels: [], issuelinks: [{ type: { inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'SHIP-3', fields: { status: { statusCategory: { key: 'indeterminate' } } } } }] } },
  { id: '3', key: 'SHIP-3', fields: { summary: 'API: gift card endpoint', issuetype: { name: 'Task' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, priority: { name: 'Medium' }, assignee: { displayName: 'Sam', accountId: 'acc-sam' }, updated: iso(20), description: 'Waiting on keys.', labels: [], issuelinks: [] } },
  { id: '4', key: 'SHIP-4', fields: { summary: '[WEB] Fix: <b>totals</b> rounding', issuetype: { name: 'Bug' }, status: { name: 'Done', statusCategory: { key: 'done' } }, priority: { name: 'Medium' }, assignee: { displayName: 'Ana' }, updated: iso(1), description: '', labels: [], issuelinks: [] } },
];

let admin = true;
let createdPage: { title: string; body: { value: string } } | null = null;
let graphMode: 'prs' | 'empty' = 'prs';
const comments: { key: string; text: string; mention?: string }[] = [];
let commentFailsFor = '';
let recentProject = '';
const moves: { key: string; update: any }[] = [];
let moveFailsFor = '';
let doneMeanwhile = '';
const g = globalThis as Record<string, unknown>;
g.__fake = {
  calls: [] as string[],
  jira: (path: string, init?: { method?: string; body?: string }) => {
    const move = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/.exec(path);
    if (move && init?.method === 'PUT') {
      if (move[1] === moveFailsFor) return { status: 400, body: { errors: { fixVersions: 'Field cannot be set.' } } };
      moves.push({ key: move[1], update: JSON.parse(init.body!).update });
      return { status: 204, body: '' };
    }
    const comment = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/comment$/.exec(path);
    if (comment && init?.method === 'POST') {
      if (comment[1] === commentFailsFor) return { status: 403, body: { errorMessages: ['You do not have permission to comment.'] } };
      const nodes = JSON.parse(init.body!).body.content[0].content;
      comments.push({ key: comment[1], text: nodes.map((n: any) => n.text ?? n.attrs?.text ?? '').join(''), mention: nodes.find((n: any) => n.type === 'mention')?.attrs?.id });
      return { status: 201, body: { id: String(comments.length) } };
    }
    if (path.startsWith('/rest/api/3/project/SHIP/versions')) return { status: 200, body: [{ id: '10010', name: '2.4', releaseDate, released: false }, { id: '10001', name: '2.3', releaseDate: '2026-10-01', released: true }] };
    if (path.startsWith('/rest/api/3/search/jql')) {
      // Global Rovo chat: the project with the most recent work in an unreleased version.
      if (JSON.parse(init?.body ?? '{}').jql?.includes('unreleasedVersions()')) return { status: 200, body: { issues: recentProject ? [{ key: `${recentProject}-9`, fields: { project: { key: recentProject } } }] : [] } };
      return { status: 200, body: { issues } };
    }
    if (path.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER_PROJECTS: { havePermission: admin } } } };
    const issueRead = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\?fields=fixVersions,status$/.exec(path);
    if (issueRead) {
      const it = issues.find((i) => i.key === issueRead[1]);
      if (!it) return { status: 404, body: { errorMessages: ['Issue does not exist'] } };
      const doneNow = issueRead[1] === doneMeanwhile;
      return { status: 200, body: { fields: { fixVersions: [{ id: '10010', name: '2.4' }], status: { statusCategory: { key: doneNow ? 'done' : it.fields.status.statusCategory.key } } } } };
    }
    if (path.startsWith('/rest/api/3/issue/SHIP-2')) return { status: 200, body: { fields: { fixVersions: [{ id: '10010', name: '2.4', releaseDate, released: false }] } } };
    return { status: 404, body: { message: `no fake for ${path}` } };
  },
  confluence: (path: string, init?: { body?: string }) => {
    if (path.startsWith('/wiki/api/v2/spaces?keys=ENG')) return { status: 200, body: { results: [{ id: '99' }] } };
    if (path.startsWith('/wiki/api/v2/spaces')) return { status: 200, body: { results: [] } };
    if (path === '/wiki/api/v2/pages') {
      createdPage = JSON.parse(init!.body!);
      return { status: 200, body: { id: '5', title: createdPage!.title, _links: { base: 'https://acme.atlassian.net/wiki', webui: '/spaces/ENG/pages/5' } } };
    }
    return { status: 404, body: {} };
  },
  graph: (_q: string, vars: Record<string, string>) => {
    if (graphMode === 'empty') return { data: Object.fromEntries(Object.keys(vars).map((k) => [k, { edges: [] }])) };
    // Done issues are SHIP-1 (open PR) and SHIP-4 (merged PR), in that order.
    const statuses: Record<string, string> = { 'ari:cloud:jira:cloud-1:issue/1': 'OPEN', 'ari:cloud:jira:cloud-1:issue/4': 'MERGED' };
    return { data: Object.fromEntries(Object.entries(vars).map(([k, ari]) => [k, { edges: [{ node: { status: statuses[ari] ?? 'UNKNOWN', displayId: '#1' } }] }])) };
  },
};

type Backend = {
  handler: (e: { call: { functionKey: string; payload?: unknown }; context: unknown }) => Promise<any>;
  checkReadiness: (p: unknown, c?: unknown) => Promise<any>;
  draftReleaseNotes: (p: unknown, c?: unknown) => Promise<any>;
  publishReleaseNotes: (p: unknown, c?: unknown) => Promise<any>;
  nudgeReleaseRisks: (p: unknown, c?: unknown) => Promise<any>;
  planScopeCut: (p: unknown, c?: unknown) => Promise<any>;
  dailySnapshots: (e?: unknown, c?: unknown, now?: () => number) => Promise<any>;
};
let be: Backend;
const pageContext = { cloudId: 'cloud-1', extension: { project: { key: 'SHIP' } } };
const call = (functionKey: string, payload: unknown = {}, context: unknown = pageContext) => be.handler({ call: { functionKey, payload }, context });

before(() => {
  buildSync({
    entryPoints: [`${root}src/index.ts`],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent',
    alias: {
      '@forge/api': `${root}test/fakes/forge-api.ts`,
      '@forge/kvs': `${root}test/fakes/forge-kvs.ts`,
      '@forge/resolver': `${root}test/fakes/forge-resolver.ts`,
    },
  });
  be = createRequire(import.meta.url)(out) as Backend;
});

test('project page: analyse scores the next release with every check wired', async () => {
  const r = await call('analyse');
  assert.equal(r.report.version.name, '2.4');
  assert.equal(r.report.verdict, 'hold');
  const ids = r.report.checks.filter((c: any) => c.level !== 'pass').map((c: any) => c.id);
  for (const id of ['blockers', 'urgent-open', 'unmerged', 'unassigned', 'stale', 'acceptance', 'unfinished']) assert.ok(ids.includes(id), `missing ${id}`);
  assert.deepEqual(r.report.checks.find((c: any) => c.id === 'unmerged').issueKeys, ['SHIP-1']);
  assert.match(r.notes.markdown, /- <b>totals<\/b> rounding \(SHIP-4\)/);
  assert.equal(r.history.length, 1);
  const again = await call('analyse');
  assert.equal(again.history.length, 1, 'one snapshot per day');
});

test('code merged check is skipped when the graph has no pull requests', async () => {
  graphMode = 'empty';
  const r = await call('analyse');
  // Shown, with the reason and what to connect, but it costs nothing and never sets the headline.
  const code = r.report.checks.find((c: any) => c.id === 'unmerged');
  assert.equal(code.level, 'skip');
  assert.equal(code.penalty, 0);
  assert.match(code.detail, /GitHub or Bitbucket/);
  assert.equal(r.report.checks.at(-1).id, 'unmerged', 'skipped checks sort last');
  assert.doesNotMatch(r.report.headline, /Skipped/);
  graphMode = 'prs';
});

test('issue panel explains one issue', async () => {
  const r = await be.handler({ call: { functionKey: 'issueRole' }, context: { cloudId: 'cloud-1', extension: { issue: { key: 'SHIP-2' }, project: { key: 'SHIP' } } } });
  assert.equal(r.release, '2.4');
  assert.match(r.role.summary, /blocked by SHIP-3, and it is holding up 2\.4/);
});

test('settings: only admins save, and saved rules change the score', async () => {
  admin = false;
  const view = await call('getSettings');
  assert.equal(view.canEdit, false);
  const denied = await call('saveSettings', { config: { staleDays: 30 } });
  assert.match(denied.error, /Only project admins/);
  admin = true;
  const saved = await call('saveSettings', { config: { staleDays: '30', skipLabels: 'internal', requireAcceptanceCriteria: false } });
  assert.equal(saved.config.staleDays, 30);
  const r = await call('analyse');
  assert.equal(r.report.checks.find((c: any) => c.id === 'stale').level, 'pass');
  assert.equal(r.report.checks.find((c: any) => c.id === 'acceptance'), undefined);
  // A partial save keeps the other settings.
  const partial = await call('saveSettings', { config: { skipLabels: 'internal, chore' } });
  assert.equal(partial.config.staleDays, 30);
  assert.equal(partial.config.requireAcceptanceCriteria, false);
  assert.deepEqual((await call('analyse')).skipLabels, ['internal', 'chore']);
  // Bad input is refused with a reason, and nothing changes.
  for (const staleDays of ['', 'abc', '0', '2.5', '9999']) {
    const bad = await call('saveSettings', { config: { staleDays } });
    assert.match(bad.error, /whole number of days/, `staleDays ${JSON.stringify(staleDays)}`);
  }
  const badLabel = await call('saveSettings', { config: { skipLabels: 'internal, two words' } });
  assert.match(badLabel.error, /two words/);
  assert.equal((await call('getSettings')).config.staleDays, 30);
  await call('saveSettings', { config: { staleDays: 14, skipLabels: 'internal, chore, tech-debt, no-release-notes', requireAcceptanceCriteria: true } });
});

test('Rovo action uses the Jira context project and returns a compact result', async () => {
  const r = await be.checkReadiness({ context: { cloudId: 'cloud-1', jira: { projectKey: 'SHIP' } } });
  assert.equal(r.release, '2.4');
  assert.ok(typeof r.score === 'number' && r.trend);
  assert.ok(r.checks.every((c: any) => !('penalty' in c)));
  const missing = await be.checkReadiness({});
  assert.match(missing.error, /project key/, 'no project named, none remembered, nothing unreleased');
  const unknown = await be.checkReadiness({ projectKey: 'ship', version: '9.9' });
  assert.deepEqual(unknown.availableReleases, ['2.4', '2.3']);
});

test('agent gets owners, blockers, points at stake and the fastest path', async () => {
  const r = await be.checkReadiness({ projectKey: 'SHIP' });
  assert.deepEqual(r.issues['SHIP-2'].blockedBy, ['SHIP-3']);
  assert.deepEqual(r.issues['SHIP-3'].blocks, ['SHIP-2']);
  assert.equal(r.issues['SHIP-2'].assignee, 'unassigned');
  assert.equal(r.issues['SHIP-3'].assignee, 'Sam');
  assert.ok(!JSON.stringify(r).includes('acc-sam'), 'account ids stay out of the agent output');
  assert.ok(!JSON.stringify(await call('analyse')).includes('acc-sam'), 'and out of the page');
  assert.ok(r.checks.every((c: any) => typeof c.pointsAtStake === 'number'));
  assert.match(r.fastestPath, /finish the blocking work \(SHIP-3, \+15\)/);
  const panel = await be.handler({ call: { functionKey: 'issueRole' }, context: { cloudId: 'cloud-1', extension: { issue: { key: 'SHIP-2' }, project: { key: 'SHIP' } } } });
  assert.ok(panel);
});

test('global Rovo chat: no project in context falls back to the last checked, then the most recent release work', async () => {
  // Nothing remembered for this user: pick the project with the most recent unreleased work.
  recentProject = 'SHIP';
  const recent = await be.checkReadiness({}, { accountId: 'judge-1' });
  assert.equal(recent.release, '2.4');
  assert.equal(recent.projectKey, 'SHIP');
  assert.match(recent.projectNote, /most recent work/);
  recentProject = '';
  // The page remembers the project the user opened; the agent then uses it with no project named.
  await be.handler({ call: { functionKey: 'analyse', payload: {} }, context: { ...pageContext, accountId: 'judge-2' } });
  const last = await be.draftReleaseNotes({}, { principal: { accountId: 'judge-2' } });
  assert.equal(last.projectKey, 'SHIP');
  assert.match(last.projectNote, /last checked/);
  assert.match(last.markdown, /SHIP-4/);
  // A named project is used as is, with no note.
  const named = await be.checkReadiness({ projectKey: 'ship' }, { accountId: 'judge-3' });
  assert.equal(named.projectNote, undefined);
  // A project that does not exist is never remembered.
  await be.checkReadiness({ projectKey: 'NOPE' }, { accountId: 'judge-4' }).catch(() => undefined);
  const after = await be.checkReadiness({}, { accountId: 'judge-4' });
  assert.match(after.error, /project key/);
});

test('global Rovo chat: a remembered project that stopped working is forgotten, and publish says which project it guessed', async () => {
  const kv = (globalThis as any).__kvs as Map<string, unknown>;
  // A project the user once checked was deleted since: fall back to recent work, forget the old one.
  kv.set('last-project:judge-5', 'GONE');
  recentProject = 'SHIP';
  const r = await be.checkReadiness({}, { accountId: 'judge-5' });
  assert.equal(r.projectKey, 'SHIP');
  assert.match(r.projectNote, /most recent work/);
  assert.equal(kv.get('last-project:judge-5'), 'SHIP', 'the working project is remembered instead');
  // One user's remembered project is never used for another user.
  kv.set('last-project:judge-6', 'SHIP');
  recentProject = '';
  assert.match((await be.checkReadiness({}, { accountId: 'judge-7' })).error, /project key/);
  // Publishing the draft of a guessed project tells the agent which project it was.
  const pub = await be.publishReleaseNotes({ spaceKey: 'ENG' }, { accountId: 'judge-6' });
  assert.equal(pub.published, true);
  assert.match(pub.projectNote, /SHIP, the project you last checked/);
});

test('what changed since the last check: page and agent both say which risks cleared or appeared', async () => {
  const kv = (globalThis as any).__kvs as Map<string, unknown>;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  // Yesterday SHIP-9 was unowned and SHIP-2 was not; today SHIP-2 is unowned and SHIP-9 is gone.
  kv.set('history:SHIP:10010', [{ date: yesterday, at: `${yesterday}T10:00:00Z`, score: 10, verdict: 'hold', done: 1, issues: 4, risks: { unassigned: ['SHIP-9'], blockers: ['SHIP-2'] } }]);
  const r = await call('analyse');
  assert.equal(r.changes.since, yesterday);
  assert.deepEqual(r.changes.cleared.map((c: any) => c.key), ['SHIP-9']);
  assert.deepEqual(r.changes.added.map((c: any) => c.key), ['SHIP-2']);
  assert.ok(r.history.find((h: any) => h.date === today).risks.blockers.includes('SHIP-2'), 'today stores its risks for tomorrow');
  const agent = await be.checkReadiness({ projectKey: 'SHIP' });
  assert.match(agent.sinceLastCheck, /cleared SHIP-9 \(Owners\); new SHIP-2 \(Owners\)/);
});

test('daily scheduled check: a release the app cannot read is dropped after a week of failures', async () => {
  const kv = (globalThis as any).__kvs as Map<string, unknown>;
  kv.set('tracked-releases', [{ projectKey: 'HIDDEN', versionId: '1', failures: 5 }]);
  await be.dailySnapshots();
  assert.deepEqual(kv.get('tracked-releases'), [{ projectKey: 'HIDDEN', versionId: '1', failures: 6 }]);
  await be.dailySnapshots();
  assert.deepEqual(kv.get('tracked-releases'), []);
});

test('global Rovo chat: a brief Jira error does not forget the remembered project', async () => {
  const kv = (globalThis as any).__kvs as Map<string, unknown>;
  const inner = (globalThis as any).__fake.jira;
  (globalThis as any).__fake.jira = (path: string, init?: any) => (path.includes('/project/SHIP/versions') ? { status: 503, body: { message: 'busy' } } : inner(path, init));
  kv.set('last-project:judge-8', 'SHIP');
  await assert.rejects(be.checkReadiness({}, { accountId: 'judge-8' }), /503/);
  assert.equal(kv.get('last-project:judge-8'), 'SHIP');
  (globalThis as any).__fake.jira = inner;
});

test('daily scheduled check: snapshots tracked releases nobody checked today, never replaces a person\'s check', async () => {
  const kv = (globalThis as any).__kvs as Map<string, unknown>;
  await call('analyse');
  assert.deepEqual((kv.get('tracked-releases') as any[])[0], { projectKey: 'SHIP', versionId: '10010' });
  const personal = structuredClone(kv.get('history:SHIP:10010')) as any[];
  const first = await be.dailySnapshots();
  assert.equal(first.recorded, 0, 'today was already checked by a person');
  assert.deepEqual(kv.get('history:SHIP:10010'), personal);
  // A day with no person checking: the app records one, marked auto.
  kv.set('history:SHIP:10010', personal.filter((h) => h.date !== new Date().toISOString().slice(0, 10)));
  const second = await be.dailySnapshots();
  assert.equal(second.recorded, 1);
  const today = (kv.get('history:SHIP:10010') as any[]).at(-1);
  assert.equal(today.auto, true);
  assert.equal(today.risks, undefined, 'the app stores no issue keys a person might not be allowed to see');
  assert.equal(today.date, new Date().toISOString().slice(0, 10));
  // A release that no longer exists (or shipped) stops being tracked; a slow run keeps the rest for tomorrow.
  kv.set('tracked-releases', [{ projectKey: 'SHIP', versionId: '10001' }, { projectKey: 'SHIP', versionId: '424242' }, { projectKey: 'SHIP', versionId: '10010' }]);
  let t = 0;
  const slow = await be.dailySnapshots(undefined, undefined, () => (t += 15_000));
  assert.deepEqual((kv.get('tracked-releases') as any[]).map((x) => x.versionId), ['10010']);
  assert.equal(slow.tracked, 1);
  kv.set('tracked-releases', [{ projectKey: 'SHIP', versionId: '10010' }, { projectKey: 'SHIP', versionId: '10011' }]);
  t = 0;
  await be.dailySnapshots(undefined, undefined, () => (t += 50_000));
  assert.deepEqual((kv.get('tracked-releases') as any[]).map((x) => x.versionId), ['10010', '10011'], 'out of time: nothing dropped');
});

test('publish: agent markdown becomes an escaped Confluence page; bad space reports an error', async () => {
  const r = await be.publishReleaseNotes({ spaceKey: 'eng', markdown: "# What's new in 2.4\n\n## New\n\n- <script>x</script> PDFs (SHIP-1)" });
  assert.equal(r.published, true);
  assert.equal(r.url, 'https://acme.atlassian.net/wiki/spaces/ENG/pages/5');
  assert.equal(createdPage!.title, "What's new in 2.4");
  assert.doesNotMatch(createdPage!.body.value, /<script|<h1>/);
  assert.match(createdPage!.body.value, /&lt;script&gt;/);
  const fromButton = await call('publishNotes', { spaceKey: 'ENG', versionId: '10010' });
  assert.equal(fromButton.published, true);
  assert.match(createdPage!.body.value, /SHIP-4/);
  // The button publishes the draft the user is looking at.
  const onScreen = await call('publishNotes', { spaceKey: 'ENG', versionId: '10010', markdown: '# Notes for 2.4\n\n- Only this line' });
  assert.equal(onScreen.published, true);
  assert.equal(createdPage!.title, 'Notes for 2.4');
  assert.match(createdPage!.body.value, /Only this line/);
  assert.doesNotMatch(createdPage!.body.value, /SHIP-4/);
  const bad = await be.publishReleaseNotes({ spaceKey: 'NOPE', markdown: '# x' });
  assert.equal(bad.published, false);
  assert.match(bad.error, /No Confluence space/);
});

// A stateful fake Jira project with no releases, like a judge's test site.
function emptyProject(opts: { failIssueNumber?: number; noPriority?: boolean; issueTypes?: { name: string }[]; versionStatus?: number } = {}) {
  const versions: { id: string; name: string; releaseDate?: string; released: boolean; archived?: boolean }[] = [];
  const created: any[] = [];
  let linkSeq = 0;
  let attempts = 0;
  const issueByKey = (key: string) => created.find((i) => i.key === key);
  const inner = (globalThis as any).__fake.jira;
  const handler = (path: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (path === '/rest/api/3/project/EMPTY/versions') return { status: 200, body: versions };
    if (path === '/rest/api/3/project/EMPTY') return { status: 200, body: { id: '777', key: 'EMPTY', issueTypes: opts.issueTypes } };
    if (path === '/rest/api/3/myself') return { status: 200, body: { accountId: 'me-1', displayName: 'Judge' } };
    if (path === '/rest/api/3/version' && method === 'POST') {
      assert.equal(body.projectId, 777);
      if (opts.versionStatus) return { status: opts.versionStatus, body: { errorMessages: ['You cannot create versions here.'] } };
      const v = { id: String(20000 + versions.length), name: body.name, releaseDate: body.releaseDate, released: false };
      versions.push(v);
      return { status: 201, body: v };
    }
    if (path === '/rest/api/3/issue' && method === 'POST') {
      attempts += 1;
      const f = body.fields;
      if (opts.noPriority && f.priority) return { status: 400, body: { errors: { priority: "Field 'priority' cannot be set. It is not on the appropriate screen, or unknown." } } };
      if (opts.failIssueNumber && attempts === opts.failIssueNumber) return { status: 500, body: { message: 'flaky' } };
      if (opts.issueTypes && !opts.issueTypes.some((t) => t.name === f.issuetype.name)) return { status: 400, body: { errors: { issuetype: 'invalid' } } };
      const key = `EMPTY-${created.length + 1}`;
      created.push({
        id: String(30000 + created.length),
        key,
        fixVersion: f.fixVersions[0].id,
        fields: {
          summary: f.summary,
          issuetype: { name: f.issuetype.name },
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          priority: { name: f.priority?.name ?? 'Medium' },
          assignee: f.assignee ? { displayName: 'Judge' } : null,
          updated: new Date().toISOString(),
          description: f.description,
          labels: f.labels,
          issuelinks: [],
        },
      });
      return { status: 201, body: { key } };
    }
    let m = path.match(/^\/rest\/api\/3\/issue\/(EMPTY-\d+)\/transitions$/);
    if (m && method === 'GET') return { status: 200, body: { transitions: [{ id: '21', to: { statusCategory: { key: 'indeterminate' } } }, { id: '31', to: { statusCategory: { key: 'done' } } }] } };
    if (m && method === 'POST') {
      const done = body.transition.id === '31';
      issueByKey(m[1]).fields.status = done ? { name: 'Done', statusCategory: { key: 'done' } } : { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
      return { status: 204, body: '' };
    }
    if (path === '/rest/api/3/issueLink' && method === 'POST') {
      // This fake's convention: outwardIssue "is blocked by" inwardIssue. The seed must cope with either.
      const id = String(++linkSeq);
      const inward = issueByKey(body.inwardIssue.key);
      const outward = issueByKey(body.outwardIssue.key);
      const type = { inward: 'is blocked by', outward: 'blocks' };
      outward.fields.issuelinks.push({ id, type, inwardIssue: { key: inward.key, fields: { status: inward.fields.status } } });
      inward.fields.issuelinks.push({ id, type, outwardIssue: { key: outward.key, fields: { status: outward.fields.status } } });
      return { status: 201, body: '' };
    }
    m = path.match(/^\/rest\/api\/3\/issueLink\/(\d+)$/);
    if (m && method === 'DELETE') {
      for (const i of created) i.fields.issuelinks = i.fields.issuelinks.filter((l: any) => l.id !== m![1]);
      return { status: 204, body: '' };
    }
    m = path.match(/^\/rest\/api\/3\/issue\/(EMPTY-\d+)\?fields=issuelinks$/);
    if (m) return { status: 200, body: { key: m[1], fields: { issuelinks: issueByKey(m[1]).fields.issuelinks } } };
    if (path.startsWith('/rest/api/3/search/jql')) {
      const id = String(body.jql.match(/fixVersion = (\d+)/)?.[1]);
      if (versions.some((v) => v.id === id)) return { status: 200, body: { issues: created.filter((i) => i.fixVersion === id) } };
    }
    return inner(path, init);
  };
  (globalThis as any).__fake.jira = handler;
  return { versions, created, links: () => linkSeq, restore: () => ((globalThis as any).__fake.jira = inner) };
}
const emptyContext = { cloudId: 'cloud-1', extension: { project: { key: 'EMPTY' } } };

test('empty project: admins can create the sample release, then it scores like a real one', async () => {
  const fake = emptyProject();
  try {
    const before = await call('analyse', {}, emptyContext);
    assert.match(before.error, /No release found in EMPTY/);
    assert.equal(before.noRelease, true);

    admin = false;
    assert.equal((await call('sampleStatus', {}, emptyContext)).canCreate, false);
    assert.match((await call('createSampleRelease', {}, emptyContext)).error, /Only project admins/);
    assert.equal(fake.created.length, 0, 'non-admins create nothing');
    admin = true;

    const status = await call('sampleStatus', {}, emptyContext);
    assert.deepEqual([status.canCreate, status.name, status.issues], [true, '2.4 Spring Menu', 10]);
    const seeded = await call('createSampleRelease', {}, emptyContext);
    assert.equal(seeded.created, true);
    assert.equal(seeded.issueKeys.length, 10);
    assert.equal(seeded.blockedKey, 'EMPTY-6', 'the page points a new visitor at the blocked issue');
    assert.deepEqual(seeded.warnings, []);
    assert.equal(fake.created.filter((i) => i.fields.status.statusCategory.key === 'done').length, 7);
    assert.equal(fake.created.find((i) => i.fields.summary.startsWith('API: payment')).fields.assignee, null);

    const after = await call('analyse', { versionId: seeded.versionId }, emptyContext);
    assert.equal(after.noRelease, undefined);
    assert.equal(after.report.version.name, '2.4 Spring Menu');
    assert.equal(after.report.verdict, 'hold');
    const blockers = after.report.checks.find((c: any) => c.id === 'blockers');
    assert.equal(blockers.level, 'fail');
    assert.deepEqual(blockers.issueKeys, ['EMPTY-6'], 'gift cards story is blocked by the API task');
    // On hold, the page shows the way to the next verdict, not the whole list to Ship it.
    assert.equal(after.pathSteps.target, 'almost');
    assert.equal(after.pathSteps.steps[0].title, 'Finish the blocking work');
    assert.equal(after.report.details['EMPTY-6'].blockedBy.length, 1);
    assert.deepEqual(after.pathSteps.steps[0].issueKeys, after.report.details['EMPTY-6'].blockedBy);
    // The History tab is not empty on a new site: labelled sample days, then today's real check.
    assert.equal(after.history.length, 5);
    assert.deepEqual(after.history.map((h: any) => Boolean(h.sample)), [true, true, true, true, false]);
    assert.match(after.trend.summary, /counting sample days/);
    assert.equal(after.trend.fromSample, true);

    // A second click does not make a second copy.
    const again = await call('createSampleRelease', {}, emptyContext);
    assert.equal(again.created, false);
    assert.equal(fake.versions.length, 1);
    assert.equal(fake.created.length, 10);
    assert.equal(fake.links(), 2, 'no extra links on the second click');

    // While another admin's run holds the lease, the button says so instead of seeding twice.
    const kv = (globalThis as unknown as { __kvs: Map<string, unknown> }).__kvs;
    kv.set('sample-release:EMPTY:lease', { token: 'someone-else', until: Date.now() + 60_000 });
    const busy = await call('createSampleRelease', {}, emptyContext);
    assert.match(busy.error, /Another admin/);
    kv.delete('sample-release:EMPTY:lease');
  } finally {
    fake.restore();
  }
});

test('sample release: a run that failed halfway resumes without duplicates', async () => {
  const fake = emptyProject({ failIssueNumber: 4 });
  try {
    const ctx = { ...emptyContext, accountId: 'ctx-7' };
    const first = await call('createSampleRelease', {}, ctx);
    assert.match(first.error, /could not create an issue \(500\)/);
    assert.doesNotMatch(first.error, /Features > Releases/, 'the Releases hint is only for release errors');
    assert.equal(fake.created.length, 3);
    // The release now exists, so the project is no longer empty: the page offers to finish instead.
    assert.equal((await call('sampleStatus', {}, ctx)).unfinished, true);
    const second = await call('createSampleRelease', {}, ctx);
    assert.equal(second.created, true);
    assert.equal(second.done, true);
    assert.equal(second.progress, undefined, 'stored progress stays on the server');
    assert.equal((await call('sampleStatus', {}, ctx)).unfinished, false);
    assert.ok(fake.created.every((i) => i.fields.assignee === null || i.fields.assignee.displayName === 'Judge'));
    assert.equal(fake.versions.length, 1);
    assert.equal(fake.created.length, 10);
    assert.equal(new Set(fake.created.map((i) => i.fields.summary)).size, 10);
    const r = await call('analyse', { versionId: second.versionId }, emptyContext);
    assert.deepEqual(r.report.checks.find((c: any) => c.id === 'blockers').issueKeys, ['EMPTY-6']);
  } finally {
    fake.restore();
  }
});

test('sample release: a project that refuses new releases gets the team-managed Releases hint', async () => {
  const fake = emptyProject({ versionStatus: 403 });
  try {
    const r = await call('createSampleRelease', {}, emptyContext);
    assert.match(r.error, /403/);
    assert.match(r.error, /If this is a team-managed project, turn on Project settings > Features > Releases first\.$/);
    assert.equal(fake.versions.length, 0);
  } finally {
    fake.restore();
  }
});

test('sample release: copes with no priority on the create screen and missing issue types', async () => {
  const fake = emptyProject({ noPriority: true, issueTypes: [{ name: 'Task' }, { name: 'Bug' }, { name: 'Subtask', subtask: true } as any] });
  try {
    const r = await call('createSampleRelease', {}, emptyContext);
    assert.equal(r.created, true);
    assert.equal(fake.created.length, 10);
    assert.match(r.warnings.join(' '), /priority/);
    assert.deepEqual([...new Set(fake.created.map((i) => i.fields.issuetype.name))].sort(), ['Bug', 'Task']);
  } finally {
    fake.restore();
  }
});

test('nudge: a preview stores the plan; only its one-time token posts it, once', async () => {
  const ctx = { context: { cloudId: 'cloud-1', jira: { projectKey: 'SHIP' } } };
  const preview = await be.nudgeReleaseRisks(ctx, { accountId: 'u1' });
  assert.equal(comments.length, 0, 'a preview writes nothing');
  assert.ok(preview.confirmationToken && preview.needsConfirmation);
  const keys = preview.preview.map((n: any) => n.key);
  // SHIP-2 is blocked, high priority and unowned; SHIP-1 is done with an open pull request; SHIP-3 is stale.
  assert.deepEqual([...keys].sort(), ['SHIP-1', 'SHIP-2', 'SHIP-3']);
  const ship2 = preview.preview.find((n: any) => n.key === 'SHIP-2').text;
  assert.match(ship2, /^Shipshape release check for 2\.4 \(score \d+\/100\): it is blocked/);
  assert.match(ship2, /nobody is assigned/);
  // Old-style or invented consent never posts.
  assert.equal((await be.nudgeReleaseRisks({ ...ctx, confirmed: 'yes' }, { accountId: 'u1' })).posted, undefined);
  assert.match((await be.nudgeReleaseRisks({ ...ctx, confirmationToken: 'made-up' }, { accountId: 'u1' })).error, /expired/);
  assert.match((await be.nudgeReleaseRisks({ confirmationToken: preview.confirmationToken }, { accountId: 'someone-else' })).error, /another user/);
  assert.equal(comments.length, 0);

  commentFailsFor = 'SHIP-3';
  const r = await be.nudgeReleaseRisks({ confirmationToken: preview.confirmationToken }, { accountId: 'u1' });
  commentFailsFor = '';
  assert.deepEqual([...r.posted].sort(), ['SHIP-1', 'SHIP-2']);
  assert.equal(r.failed[0].key, 'SHIP-3');
  assert.match(r.failed[0].error, /403/);
  // The posted text is exactly what the user saw.
  assert.equal(comments.find((c) => c.key === 'SHIP-2')!.text, ship2);
  // Saying yes twice posts nothing more.
  const again = await be.nudgeReleaseRisks({ confirmationToken: preview.confirmationToken }, { accountId: 'u1' });
  assert.match(again.error, /already posted/);
  assert.equal(comments.length, 2);
  comments.length = 0;
  // The assignee is @mentioned (so they are notified), shown by name in the preview, posted as an ADF mention.
  const p2 = await be.nudgeReleaseRisks(ctx, { accountId: 'u1' });
  assert.match(p2.preview.find((n: any) => n.key === 'SHIP-3').text, /^@Sam Shipshape release check/);
  assert.ok(!JSON.stringify(p2).includes('acc-sam'));
  await be.nudgeReleaseRisks({ confirmationToken: p2.confirmationToken }, { accountId: 'u1' });
  const sam = comments.find((c) => c.key === 'SHIP-3')!;
  assert.equal(sam.mention, 'acc-sam');
  assert.equal(sam.text, p2.preview.find((n: any) => n.key === 'SHIP-3').text);
  assert.equal(comments.find((c) => c.key === 'SHIP-2')!.mention, undefined, 'unassigned: no mention');
  comments.length = 0;
});

test('agent output lists a skipped check under notChecked, not as a risk', async () => {
  graphMode = 'empty';
  const r = await be.checkReadiness({ context: { cloudId: 'cloud-1', jira: { projectKey: 'SHIP' } } });
  graphMode = 'prs';
  assert.ok(r.checks.every((c: any) => c.level !== 'skip'));
  assert.equal(r.notChecked[0].title, 'Code merged');
});

test('scope cut: a preview moves nothing; only its one-time token moves the previewed issues, re-checked first', async () => {
  moves.length = 0;
  const ctx = { context: { cloudId: 'cloud-1', jira: { projectKey: 'SHIP' } } };
  const preview = await be.planScopeCut(ctx, { accountId: 'u1' });
  assert.equal(moves.length, 0, 'a preview changes nothing');
  assert.ok(preview.confirmationToken && preview.needsConfirmation, JSON.stringify(preview).slice(0, 300));
  // SHIP-2 is blocked, unowned and high priority: moving it helps most. SHIP-3 blocks it, so it can only go after.
  assert.equal(preview.cuts[0].key, 'SHIP-2');
  assert.equal(preview.cuts[0].highPriority, true);
  assert.ok(preview.cuts[0].why.includes('Blocked work'));
  assert.ok(!preview.cuts[0].why.includes('Unfinished work'));
  assert.notEqual(preview.verdictAfter, preview.verdictBefore);
  // 2.4 is the only unreleased version, so the work would go back to the backlog.
  assert.match(preview.moveTo, /backlog/);
  assert.match((await be.planScopeCut({ ...ctx, confirmationToken: 'made-up' }, { accountId: 'u1' })).error, /expired/);
  assert.match((await be.planScopeCut({ confirmationToken: preview.confirmationToken }, { accountId: 'someone-else' })).error, /another user/);
  assert.equal(moves.length, 0);
  // One issue was finished after the preview: it stays. A move Jira refuses is reported.
  const keys: string[] = preview.cuts.map((c: any) => c.key);
  doneMeanwhile = keys[1] ?? '';
  moveFailsFor = keys[2] ?? '';
  const r = await be.planScopeCut({ confirmationToken: preview.confirmationToken }, { accountId: 'u1' });
  doneMeanwhile = '';
  moveFailsFor = '';
  assert.equal(r.moved[0], 'SHIP-2');
  if (keys[1]) assert.deepEqual(r.skipped, [{ key: keys[1], reason: 'done since the preview, so it stays in the release' }]);
  if (keys[2]) assert.match(r.failed[0].error, /400/);
  assert.deepEqual(moves[0], { key: 'SHIP-2', update: { fixVersions: [{ remove: { id: '10010' } }] } });
  assert.equal(moves.length, 1 + Math.max(0, keys.length - 3));
  const again = await be.planScopeCut({ confirmationToken: preview.confirmationToken }, { accountId: 'u1' });
  assert.match(again.error, /already applied/);
  assert.ok(!JSON.stringify(preview).includes('acc-sam'), 'no account ids in the preview');
  // The page never gets the scoring inputs.
  const page = await call('analyse');
  assert.equal(page.inputs, undefined);
  // The page shows the same cut as one read-only line, with names only.
  assert.equal(page.cut.keys[0], 'SHIP-2');
  assert.deepEqual(page.cut.highPriority, ['SHIP-2']);
  assert.notEqual(page.cut.verdictAfter, page.report.verdict);
  assert.equal(page.cut.target, undefined, 'no later release in the fake project');
});
