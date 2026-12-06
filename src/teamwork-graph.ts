import api from '@forge/api';
import { GRAPH_BATCH, buildPullRequestQuery, issueAri, parsePullRequestResponse } from './core/graph';
import type { ReleaseIssue } from './core/types';

const MAX_DONE_ISSUES = 60;

/**
 * Linked pull request statuses for the done issues in a release, as the user.
 * Returns undefined when the Teamwork Graph is unavailable (no cloud id,
 * preview API missing, scopes not granted, no connected source code tool).
 */
export async function getPullRequestStatuses(cloudId: string | undefined, issues: ReleaseIssue[]): Promise<Map<string, string[]> | undefined> {
  if (!cloudId) return undefined;
  const done = issues.filter((i) => i.statusCategory === 'done' && i.id).slice(0, MAX_DONE_ISSUES);
  if (done.length === 0) return undefined;
  const user = api.asUser() as unknown as {
    requestTeamworkGraph?: (query: string, variables?: unknown) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  };
  if (typeof user.requestTeamworkGraph !== 'function') return undefined;

  const all = new Map<string, string[]>();
  let anyUsable = false;
  try {
    for (let start = 0; start < done.length; start += GRAPH_BATCH) {
      const batch = done.slice(start, start + GRAPH_BATCH);
      const variables = Object.fromEntries(batch.map((issue, i) => [`i${i}`, issueAri(cloudId, issue.id!)]));
      const res = await user.requestTeamworkGraph(buildPullRequestQuery(batch.length), variables);
      if (!res.ok) return undefined;
      const body = (await res.json()) as { errors?: unknown };
      if (body?.errors) console.warn('Teamwork Graph returned errors; the code merged check may be skipped', JSON.stringify(body.errors).slice(0, 2000));
      const parsed = parsePullRequestResponse(body, batch.map((i) => i.key));
      if (!parsed) continue;
      anyUsable = true;
      for (const [k, v] of parsed) all.set(k, v);
    }
  } catch (e) {
    console.warn('Teamwork Graph unavailable, skipping the code merged check', e);
    return undefined;
  }
  // No pull requests linked anywhere usually means no connected source tool: skip, do not judge.
  if (!anyUsable || [...all.values()].every((v) => v.length === 0)) return undefined;
  return all;
}
