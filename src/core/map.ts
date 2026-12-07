import type { ReleaseIssue, ReleaseVersion, StatusCategory } from './types';

// Minimal shapes of the Jira REST v3 responses we read.
export interface JiraIssue {
  id?: string;
  key: string;
  fields: {
    summary?: string;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string } | null;
    assignee?: { displayName?: string; accountId?: string } | null;
    updated?: string;
    description?: unknown;
    labels?: string[];
    issuelinks?: {
      type?: { inward?: string; outward?: string };
      inwardIssue?: { key: string; fields?: { status?: { statusCategory?: { key?: string } } } };
      outwardIssue?: { key: string; fields?: { status?: { statusCategory?: { key?: string } } } };
    }[];
  };
}

export interface JiraVersion {
  id: string;
  name: string;
  releaseDate?: string;
  released?: boolean;
  archived?: boolean;
}

/** Flatten Atlassian Document Format (or a plain string) to text. */
export function adfToText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (typeof node === 'object') {
    const n = node as { type?: string; text?: string; content?: unknown[] };
    if (n.type === 'text') return n.text ?? '';
    const inner = adfToText(n.content ?? []);
    // List and task items keep a marker, so a checklist can be told apart from paragraphs.
    if (n.type === 'listItem') return `- ${inner}\n`;
    if (n.type === 'taskItem') return `- [ ] ${inner}\n`;
    const block = ['paragraph', 'heading', 'codeBlock', 'blockquote'];
    return n.type && block.includes(n.type) ? `${inner}\n` : inner;
  }
  return '';
}

function category(key: string | undefined): StatusCategory {
  if (key === 'done') return 'done';
  if (key === 'indeterminate') return 'indeterminate';
  return 'new';
}

export function mapIssue(issue: JiraIssue): ReleaseIssue {
  const f = issue.fields;
  const openBlockers: string[] = [];
  for (const link of f.issuelinks ?? []) {
    // "A is blocked by B": on A, the link has inwardIssue B with inward text "is blocked by".
    if (link.inwardIssue && /blocked by/i.test(link.type?.inward ?? '')) {
      if (link.inwardIssue.fields?.status?.statusCategory?.key !== 'done') openBlockers.push(link.inwardIssue.key);
    }
  }
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary ?? '',
    type: f.issuetype?.name ?? 'Task',
    status: f.status?.name ?? '',
    statusCategory: category(f.status?.statusCategory?.key),
    priority: f.priority?.name ?? 'Medium',
    assignee: f.assignee?.displayName ?? null,
    assigneeId: f.assignee?.accountId ?? null,
    updated: f.updated ?? new Date(0).toISOString(),
    descriptionText: adfToText(f.description).trim(),
    labels: f.labels ?? [],
    openBlockers,
  };
}

export function mapVersion(v: JiraVersion): ReleaseVersion {
  return { id: String(v.id), name: v.name, releaseDate: v.releaseDate ?? null, released: Boolean(v.released) };
}

/** Pick the version a user most likely means: exact name, then partial, then the next unreleased one. */
export function pickVersion(versions: ReleaseVersion[], query?: string): ReleaseVersion | undefined {
  const q = query?.trim().toLowerCase();
  if (q) {
    return (
      versions.find((v) => v.name.toLowerCase() === q || v.id === q) ??
      versions.find((v) => v.name.toLowerCase().includes(q))
    );
  }
  const upcoming = versions
    .filter((v) => !v.released)
    .sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999'));
  return upcoming[0] ?? versions[versions.length - 1];
}
