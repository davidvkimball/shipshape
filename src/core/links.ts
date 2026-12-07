// Links into Jira for the issues a check names. Relative URLs, so they work on any site the app
// is installed on. Only well-formed issue keys are linked; anything else is dropped.

const KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

export function issueUrl(key: string): string | undefined {
  return KEY.test(key) ? `/browse/${key}` : undefined;
}

/** A Jira issue search listing exactly these issues, or undefined when none are valid. */
export const MAX_SEARCH_KEYS = 50;

/** Undefined above MAX_SEARCH_KEYS keys, so the URL stays well under request-line limits. */
export function searchUrl(keys: string[]): string | undefined {
  const valid = [...new Set(keys.filter((k) => KEY.test(k)))];
  if (valid.length === 0 || valid.length > MAX_SEARCH_KEYS) return undefined;
  return `/issues/?jql=${encodeURIComponent(`key in (${valid.join(', ')}) ORDER BY priority DESC`)}`;
}
