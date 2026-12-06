// Teamwork Graph: linked pull requests for Jira work items, via the curated
// query `jiraWorkItemLinkedExternalPullRequests(id: ID!)`. Several issues are
// fetched in one request with GraphQL aliases. The parser is defensive: if
// the response does not look as expected it returns null, and the caller
// skips the check rather than guessing.

export const GRAPH_BATCH = 10;

export function issueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export function buildPullRequestQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$i${i}: ID!`).join(', ');
  const fields = Array.from(
    { length: count },
    (_, i) =>
      `  i${i}: jiraWorkItemLinkedExternalPullRequests(id: $i${i}, first: 25) {\n    edges { node { ... on ExternalPullRequest { status displayId } } }\n  }`,
  ).join('\n');
  return `query shipshape_linkedPullRequests(${vars}) {\n${fields}\n}`;
}

/** Map alias results back to issue keys. Returns null if nothing usable came back. */
export function parsePullRequestResponse(body: unknown, keys: string[]): Map<string, string[]> | null {
  const data = (body as { data?: Record<string, unknown> } | null)?.data;
  if (!data || typeof data !== 'object') return null;
  const out = new Map<string, string[]>();
  let usable = false;
  keys.forEach((key, i) => {
    const conn = data[`i${i}`] as { edges?: { node?: { status?: unknown } | null }[] } | null | undefined;
    if (!conn || !Array.isArray(conn.edges)) return;
    usable = true;
    const statuses = conn.edges.map((e) => e?.node?.status).filter((s): s is string => typeof s === 'string');
    out.set(key, statuses);
  });
  return usable ? out : null;
}
