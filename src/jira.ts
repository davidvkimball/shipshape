import api, { route } from '@forge/api';
import { mapIssue, mapVersion, type JiraIssue, type JiraVersion } from './core/map';
import type { ReleaseIssue, ReleaseVersion } from './core/types';

const FIELDS = ['summary', 'issuetype', 'status', 'priority', 'assignee', 'updated', 'description', 'labels', 'issuelinks'];
const MAX_ISSUES = 500;

/** Who a Jira call runs as: the user (pages, agent) or the app (the daily scheduled snapshot). */
export type Caller = 'user' | 'app';
const as = (who: Caller) => (who === 'app' ? api.asApp() : api.asUser());

async function json<T>(res: { ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }): Promise<T> {
  if (!res.ok) throw new Error(`Jira request failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as T;
}

export async function getVersions(projectKey: string, who: Caller = 'user'): Promise<ReleaseVersion[]> {
  const res = await as(who).requestJira(route`/rest/api/3/project/${projectKey}/versions`, {
    headers: { Accept: 'application/json' },
  });
  const versions = await json<JiraVersion[]>(res);
  return versions.filter((v) => !v.archived).map(mapVersion);
}

export async function getReleaseIssues(versionId: string, who: Caller = 'user'): Promise<ReleaseIssue[]> {
  const issues: ReleaseIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const res = await as(who).requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql: `fixVersion = ${Number(versionId)} ORDER BY priority DESC, key ASC`,
        fields: FIELDS,
        maxResults: 100,
        nextPageToken,
      }),
    });
    const page = await json<{ issues: JiraIssue[]; nextPageToken?: string }>(res);
    issues.push(...page.issues.map(mapIssue));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken && issues.length < MAX_ISSUES);
  return issues;
}

/**
 * The project of the most recently updated issue in any unreleased fix version the user can see.
 * Used when the agent is asked from global Rovo chat, where there is no current project.
 */
export async function findRecentReleaseProject(): Promise<string | undefined> {
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql: 'fixVersion in unreleasedVersions() ORDER BY updated DESC', fields: ['project'], maxResults: 1 }),
  });
  const page = await json<{ issues: { key: string; fields?: { project?: { key?: string } } }[] }>(res);
  const issue = page.issues[0];
  return issue ? (issue.fields?.project?.key ?? issue.key.split('-')[0]) : undefined;
}

/** An issue's fix versions and whether it is done, read just before moving it. */
export async function getIssueRelease(issueKey: string): Promise<{ fixVersionIds: string[]; done: boolean }> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=fixVersions,status`, {
    headers: { Accept: 'application/json' },
  });
  const issue = await json<{ fields: { fixVersions?: JiraVersion[]; status?: { statusCategory?: { key?: string } } } }>(res);
  return { fixVersionIds: (issue.fields.fixVersions ?? []).map((v) => String(v.id)), done: issue.fields.status?.statusCategory?.key === 'done' };
}

export async function getIssueFixVersions(issueKey: string): Promise<ReleaseVersion[]> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=fixVersions`, {
    headers: { Accept: 'application/json' },
  });
  const issue = await json<{ fields: { fixVersions?: JiraVersion[] } }>(res);
  return (issue.fields.fixVersions ?? []).map(mapVersion);
}

/** Adds a comment to an issue as the user (needs write:jira-work), @mentioning the assignee when given. */
export async function addComment(issueKey: string, text: string, mention?: { accountId: string; name: string }): Promise<void> {
  // An ADF mention notifies the assignee directly, not only the issue's watchers.
  const content = mention
    ? [{ type: 'mention', attrs: { id: mention.accountId, text: `@${mention.name}` } }, { type: 'text', text: ` ${text}` }]
    : [{ type: 'text', text }];
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content }] } }),
  });
  await json<unknown>(res);
}

/** Moves an issue out of one release and into another (or out only), as the user (needs write:jira-work). */
export async function moveToRelease(issueKey: string, fromVersionId: string, toVersionId?: string): Promise<void> {
  const fixVersions = [{ remove: { id: fromVersionId } }, ...(toVersionId ? [{ add: { id: toVersionId } }] : [])];
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { fixVersions } }),
  });
  // Jira answers 204 No Content on success.
  if (!res.ok) throw new Error(`Jira request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
}
