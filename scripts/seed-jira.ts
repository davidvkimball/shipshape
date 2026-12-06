// Seeds a Jira Cloud project with the sample release so the demo video has
// real data. Run it yourself against your own developer site:
//
//   JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com \
//   JIRA_API_TOKEN=... JIRA_PROJECT=SHIP node scripts/seed-jira.ts
//
// It creates a fix version, ten issues, moves them to the right status, and
// links one blocker. It does not delete anything.
import { mapIssue, type JiraIssue } from '../src/core/map.ts';
import { SAMPLE_ISSUES, SAMPLE_VERSION } from './sample-release.ts';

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

const doc = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const project = await jira<{ id: string }>(`/rest/api/3/project/${JIRA_PROJECT}`);
const me = await jira<{ accountId: string }>('/rest/api/3/myself');
const releaseDate = new Date(Date.now() + SAMPLE_VERSION.releaseDays * 86_400_000).toISOString().slice(0, 10);
const version = await jira<{ id: string }>('/rest/api/3/version', {
  method: 'POST',
  body: { name: SAMPLE_VERSION.name, projectId: Number(project.id), releaseDate },
});
console.log(`Created version ${SAMPLE_VERSION.name} (${version.id}), release date ${releaseDate}`);

const keys = new Map<string, string>();
for (const s of SAMPLE_ISSUES) {
  const created = await jira<{ key: string }>('/rest/api/3/issue', {
    method: 'POST',
    body: {
      fields: {
        project: { key: JIRA_PROJECT },
        issuetype: { name: s.type },
        summary: s.summary,
        description: doc(s.description),
        priority: { name: s.priority },
        labels: s.labels ?? [],
        fixVersions: [{ id: version.id }],
        // Explicit null so the project's default assignee does not kick in.
        assignee: s.unassigned ? null : { accountId: me.accountId },
      },
    },
  });
  keys.set(s.ref, created.key);

  if (s.state !== 'todo') {
    const target = s.state === 'done' ? 'done' : 'indeterminate';
    const { transitions } = await jira<{ transitions: { id: string; to: { statusCategory: { key: string } } }[] }>(
      `/rest/api/3/issue/${created.key}/transitions`,
    );
    const t = transitions.find((x) => x.to.statusCategory.key === target);
    if (t) await jira(`/rest/api/3/issue/${created.key}/transitions`, { method: 'POST', body: { transition: { id: t.id } } });
    else console.warn(`No transition to ${target} for ${created.key}; move it by hand.`);
  }
  console.log(`${created.key}  ${s.state.padEnd(8)} ${s.summary}`);
}

// Link blockers. Jira's link direction in the API is easy to get backwards,
// so create it, read it back, and flip it if needed.
for (const s of SAMPLE_ISSUES.filter((i) => i.blockedBy)) {
  const blocked = keys.get(s.ref)!;
  const blocker = keys.get(s.blockedBy!)!;
  const readBlockers = async () => {
    const issue = await jira<JiraIssue>(`/rest/api/3/issue/${blocked}?fields=issuelinks`);
    return { issue, blockers: mapIssue(issue).openBlockers };
  };
  await jira('/rest/api/3/issueLink', { method: 'POST', body: { type: { name: 'Blocks' }, inwardIssue: { key: blocked }, outwardIssue: { key: blocker } } });
  let check = await readBlockers();
  if (!check.blockers.includes(blocker)) {
    const linkId = (check.issue.fields.issuelinks as ({ id?: string } & object)[] | undefined)?.[0]?.id;
    if (linkId) await jira(`/rest/api/3/issueLink/${linkId}`, { method: 'DELETE' });
    await jira('/rest/api/3/issueLink', { method: 'POST', body: { type: { name: 'Blocks' }, inwardIssue: { key: blocker }, outwardIssue: { key: blocked } } });
    check = await readBlockers();
  }
  console.log(`${blocker} blocks ${blocked}: ${check.blockers.includes(blocker) ? 'ok' : 'check this link by hand'}`);
}

console.log('\nDone. Open the project, then Apps > Shipshape. Note: the stale work check needs issues untouched for 14 days, so it will not show on fresh data.');
