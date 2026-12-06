// Fake @forge/api: routes requests to an in-memory Jira and Confluence.
type Handler = (path: string, init?: { method?: string; body?: string }) => { status: number; body: unknown };
const g = globalThis as unknown as { __fake: { jira: Handler; confluence: Handler; graph?: (q: string, v: unknown) => unknown; calls: string[] } };

function respond(r: { status: number; body: unknown }) {
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: async () => r.body,
    text: async () => JSON.stringify(r.body),
  };
}

export function route(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ''), '');
}

const user = {
  requestJira: async (path: string, init?: { method?: string; body?: string }) => {
    g.__fake.calls.push(`jira ${init?.method ?? 'GET'} ${path}`);
    return respond(g.__fake.jira(path, init));
  },
  requestConfluence: async (path: string, init?: { method?: string; body?: string }) => {
    g.__fake.calls.push(`confluence ${init?.method ?? 'GET'} ${path}`);
    return respond(g.__fake.confluence(path, init));
  },
  requestTeamworkGraph: async (query: string, variables: unknown) => {
    g.__fake.calls.push('graph');
    const body = g.__fake.graph ? g.__fake.graph(query, variables) : { data: {} };
    return respond({ status: 200, body });
  },
};

const api = { asUser: () => user, asApp: () => user };
export default api;
