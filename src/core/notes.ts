import type { ReleaseIssue, ReleaseVersion } from './types';

export const SKIP_LABELS = new Set(['internal', 'no-release-notes', 'tech-debt', 'chore']);

export interface NoteSection {
  title: string;
  items: { key: string; text: string }[];
}

export interface ReleaseNotes {
  title: string;
  sections: NoteSection[];
  skipped: string[];
  markdown: string;
}

const FIX_TYPES = new Set(['bug', 'defect', 'incident']);
const NEW_TYPES = new Set(['story', 'feature', 'new feature', 'epic']);

/** Turn a ticket title into something a customer can read. */
export function cleanSummary(summary: string, isFix: boolean): string {
  let s = summary.trim();
  // Drop leading tags like "[FE]", "(api)", "BE:" or "UI -".
  for (;;) {
    // An acronym only counts as a tag with "X:" or "X - " / "X | ", so "HTTPS-only" survives.
    const next = s.replace(/^(\[[^\]]*\]|\([^)]*\)|[A-Z]{2,6}(?::|\s+[-|](?=\s)))\s*/, '');
    if (next === s) break;
    s = next;
  }
  // Whole words only: "Fixture", "Resolver", "Bugs" and "Fixed-price" are left alone.
  if (isFix) s = s.replace(/^(fix(es|ed)?|bug(fix)?|resolve[sd]?|hotfix)(?![\w-])\s*[:\-]?\s*/i, '');
  s = s.replace(/\s+/g, ' ').replace(/[.\s]+$/, '');
  if (!s) return summary.trim();
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (!isFix) return s;
  // Keep acronyms like "API" or "SSO" intact.
  const keepCase = s.length > 1 && s.charAt(1) !== s.charAt(1).toLowerCase();
  return `Fixed: ${keepCase ? s : s.charAt(0).toLowerCase() + s.slice(1)}`;
}

export function buildReleaseNotes(version: ReleaseVersion, issues: ReleaseIssue[], skipLabels: Iterable<string> = SKIP_LABELS): ReleaseNotes {
  const skip = new Set([...skipLabels].map((l) => l.toLowerCase()));
  const done = issues.filter((i) => i.statusCategory === 'done');
  const skipped: string[] = [];
  const sections: NoteSection[] = [
    { title: 'New', items: [] },
    { title: 'Improved', items: [] },
    { title: 'Fixed', items: [] },
  ];

  for (const issue of done) {
    if (issue.labels.some((l) => skip.has(l.toLowerCase())) || issue.type.toLowerCase() === 'sub-task' || issue.type.toLowerCase() === 'subtask') {
      skipped.push(issue.key);
      continue;
    }
    const type = issue.type.toLowerCase();
    const isFix = FIX_TYPES.has(type);
    const section = isFix ? sections[2] : NEW_TYPES.has(type) ? sections[0] : sections[1];
    section.items.push({ key: issue.key, text: cleanSummary(issue.summary, isFix) });
  }

  const kept = sections.filter((s) => s.items.length > 0);
  const title = `What's new in ${version.name}`;
  const lines = [`# ${title}`];
  if (version.releaseDate) lines.push('', `${version.released ? 'Released' : 'Planned for'} ${version.releaseDate}`);
  for (const s of kept) {
    lines.push('', `## ${s.title}`, '');
    for (const item of s.items) lines.push(`- ${item.text} (${item.key})`);
  }
  if (kept.length === 0) lines.push('', 'No customer facing changes are done yet.');

  return { title, sections: kept, skipped, markdown: lines.join('\n') + '\n' };
}
