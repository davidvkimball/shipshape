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
  { id: '3', key: 'SHIP-3', fields: { summary: 'API: gift card endpoint', issuetype: { name: 'Task' }, status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, priority: { name: 'Medium' }, assignee: { displayName: 'Sam' }, updated: iso(20), description: 'Waiting on keys.', labels: [], issuelinks: [] } },
  { id: '4', key: 'SHIP-4', fields: { summary: '[WEB] Fix: <b>totals</b> rounding', issuetype: { name: 'Bug' }, status: { name: 'Done', statusCategory: { key: 'done' } }, priority: { name: 'Medium' }, assignee: { displayName: 'Ana' }, updated: iso(1), description: '', labels: [], issuelinks: [] } },
];

let admin = true;
let createdPage: { title: string; body: { value: string } } | null = null;
let graphMode: 'prs' | 'empty' = 'prs';
const g = globalThis as Record<string, unknown>;
g.__fake = {
  calls: [] as string[],
  jira: (path: string) => {
    if (path.startsWith('/rest/api/3/project/SHIP/versions')) return { status: 200, body: [{ id: '10010', name: '2.4', releaseDate, released: false }, { id: '10001', name: '2.3', releaseDate: '2026-10-01', released: true }] };
    if (path.startsWith('/rest/api/3/search/jql')) return { status: 200, body: { issues } };
    if (path.startsWith('/rest/api/3/mypermissions')) return { status: 200, body: { permissions: { ADMINISTER_PROJECTS: { havePermission: admin } } } };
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
  assert.match(r.notes.markdown, /Fixed: <b>totals<\/b> rounding \(SHIP-4\)/);
  assert.equal(r.history.length, 1);
  const again = await call('analyse');
  assert.equal(again.history.length, 1, 'one snapshot per day');
});

test('code merged check is skipped when the graph has no pull requests', async () => {
  graphMode = 'empty';
  const r = await call('analyse');
  assert.equal(r.report.checks.find((c: any) => c.id === 'unmerged'), undefined);
  graphMode = 'prs';
});

test('issue panel explains one issue', async () => {
  const r = await be.handler({ call: { functionKey: 'issueRole' }, context: { cloudId: 'cloud-1', extension: { issue: { key: 'SHIP-2' }, project: { key: 'SHIP' } } } });
  assert.equal(r.release, '2.4');
  assert.match(r.role.summary, /blocked, and it is holding up 2\.4/);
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
  assert.match(missing.error, /project key/);
  const unknown = await be.checkReadiness({ projectKey: 'ship', version: '9.9' });
  assert.deepEqual(unknown.availableReleases, ['2.4', '2.3']);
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
