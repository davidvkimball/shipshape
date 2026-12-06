// Forge adapter for the shared seeding core: every call runs as the user,
// so Jira's own permissions decide what they may create.
import api, { route } from '@forge/api';
import type { JiraIssue } from './core/map';
import type { SeedJira } from './core/seed';

type Res = { ok: boolean; status: number; text(): Promise<string> };

async function body<T>(res: Res, what: string): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    const error = new Error(`Jira could not ${what} (${res.status}): ${text.slice(0, 300)}`) as Error & { detail?: string };
    error.detail = text;
    throw error;
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };
const get = (r: ReturnType<typeof route>) => api.asUser().requestJira(r, { headers: { Accept: 'application/json' } });
const post = (r: ReturnType<typeof route>, data: unknown) =>
  api.asUser().requestJira(r, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(data) });

export const forgeSeedJira: SeedJira = {
  project: async (key) => body(await get(route`/rest/api/3/project/${key}`), 'read the project'),
  myself: async () => body(await get(route`/rest/api/3/myself`), 'read your account'),
  versions: async (key) => body(await get(route`/rest/api/3/project/${key}/versions`), 'read the releases'),
  issuesInVersion: async (versionId) => {
    const res = await post(route`/rest/api/3/search/jql`, { jql: `fixVersion = ${Number(versionId)}`, fields: ['summary', 'status'], maxResults: 100 });
    const page = await body<{ issues: { key: string; fields: { summary: string; status?: { statusCategory?: { key?: string } } } }[] }>(res, 'read the release');
    return page.issues.map((i) => ({ key: i.key, summary: i.fields.summary, statusCategory: i.fields.status?.statusCategory?.key }));
  },
  createVersion: async (data) => body(await post(route`/rest/api/3/version`, data), 'create the release'),
  createIssue: async (data) => body(await post(route`/rest/api/3/issue`, data), 'create an issue'),
  setFixVersion: async (key, versionId) => {
    await body(
      await api.asUser().requestJira(route`/rest/api/3/issue/${key}`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ update: { fixVersions: [{ add: { id: versionId } }] } }),
      }),
      'add an issue to the release',
    );
  },
  transitions: async (key) => body(await get(route`/rest/api/3/issue/${key}/transitions`), 'read transitions'),
  transition: async (key, id) => {
    await body(await post(route`/rest/api/3/issue/${key}/transitions`, { transition: { id } }), 'move an issue');
  },
  link: async (inwardKey, outwardKey) => {
    await body(
      await post(route`/rest/api/3/issueLink`, { type: { name: 'Blocks' }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } }),
      'link issues',
    );
  },
  issueLinks: async (key) => body<JiraIssue>(await get(route`/rest/api/3/issue/${key}?fields=issuelinks`), 'read issue links'),
  deleteLink: async (id) => {
    await body(await api.asUser().requestJira(route`/rest/api/3/issueLink/${id}`, { method: 'DELETE' }), 'remove a link');
  },
};
