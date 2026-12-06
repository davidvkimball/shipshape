// Seeds a Jira Cloud project with the sample release so the demo video has
// real data. Run it yourself against your own developer site:
//
//   JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
//   JIRA_API_TOKEN=... JIRA_PROJECT=SHIP node scripts/seed-jira.ts
//
// It creates a fix version, ten issues, moves them to the right status, and
// links one blocker. It does not delete anything. The app's "Create a sample
// release" button runs the same code (src/core/seed.ts) as the signed-in user.
import { seedSampleRelease, type SeedJira } from '../src/core/seed.ts';
import { mapIssue } from '../src/core/map.ts';
import { SAMPLE_ISSUES, SAMPLE_VERSION } from '../src/core/sample-release.ts';

const { JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_API_TOKEN || !JIRA_PROJECT) {
  console.error('Set JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN and JIRA_PROJECT first.');
  process.exit(1);
}
const auth = 'Basic ' + Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');

async function jira<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${JIRA_SITE!.replace(/\/$/, '')}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} failed (${res.status}): ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const e = encodeURIComponent;
const client: SeedJira = {
  project: (key) => jira(`/rest/api/3/project/${e(key)}`),
  myself: () => jira('/rest/api/3/myself'),
  versions: (key) => jira(`/rest/api/3/project/${e(key)}/versions`),
  issuesInVersion: async (versionId) => {
    const page = await jira<{ issues: { key: string; fields: { summary: string; status?: { statusCategory?: { key?: string } } } }[] }>('/rest/api/3/search/jql', {
      method: 'POST',
      body: { jql: `fixVersion = ${Number(versionId)}`, fields: ['summary', 'status'], maxResults: 100 },
    });
    return page.issues.map((i) => ({ key: i.key, summary: i.fields.summary, statusCategory: i.fields.status?.statusCategory?.key }));
  },
  createVersion: (body) => jira('/rest/api/3/version', { method: 'POST', body }),
  createIssue: (body) => jira('/rest/api/3/issue', { method: 'POST', body }),
  setFixVersion: async (key, versionId) => {
    await jira(`/rest/api/3/issue/${e(key)}`, { method: 'PUT', body: { update: { fixVersions: [{ add: { id: versionId } }] } } });
  },
  transitions: (key) => jira(`/rest/api/3/issue/${e(key)}/transitions`),
  transition: (key, id) => jira(`/rest/api/3/issue/${e(key)}/transitions`, { method: 'POST', body: { transition: { id } } }),
  link: (inwardKey, outwardKey) =>
    jira('/rest/api/3/issueLink', { method: 'POST', body: { type: { name: 'Blocks' }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } } }),
  issueLinks: (key) => jira(`/rest/api/3/issue/${e(key)}?fields=issuelinks`),
  deleteLink: (id) => jira(`/rest/api/3/issueLink/${e(id)}`, { method: 'DELETE' }),
};

const result = await seedSampleRelease(client, JIRA_PROJECT, {
  sample: { version: SAMPLE_VERSION, issues: SAMPLE_ISSUES },
  openBlockers: (issue) => mapIssue(issue).openBlockers,
});
if (!result.created) {
  console.log(`${JIRA_PROJECT} already has the complete sample release ${result.versionName}; nothing created.`);
} else {
  console.log(`${result.versionName}: ${result.issueKeys.join(', ')}`);
}
for (const w of result.warnings) console.warn(w);
console.log('\nDone. Open the project, then Apps > Shipshape. Note: the stale work check needs issues untouched for 14 days, so it will not show on fresh data.');
