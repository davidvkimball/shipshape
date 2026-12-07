// Nudges: one short Jira comment on each issue that is holding a release back, so the people
// who can fix it hear about it where they work. Pure: builds the plan; src/index.ts posts it.
// Type-only imports, so Node can run this file directly in tests (as the other core modules do).
import type { ReadinessReport } from './types';

/** Checks worth a comment: someone can act on these today. */
const NUDGE_CHECKS = new Set(['blockers', 'urgent-open', 'unmerged', 'unassigned', 'stale']);
export const MAX_NUDGES = 10;

const ASK: Record<string, string> = {
  blockers: 'it is blocked by open work; can the blocker be finished first, or the link removed if it no longer applies?',
  'urgent-open': 'it is high priority and still open; is it on track for the release?',
  unmerged: 'it is done in Jira, but its pull request is still open; can it be merged or the status corrected?',
  unassigned: 'nobody is assigned; who will take it?',
  stale: 'it has not moved in a while; is it still planned for this release?',
};

export interface Nudge {
  key: string;
  text: string;
  /** The assignee, @mentioned at the start of the comment so they get notified. */
  mention?: { accountId: string; name: string };
}

export function planNudges(report: ReadinessReport): { nudges: Nudge[]; more: number } {
  const keys: string[] = [];
  for (const c of report.checks) {
    if (!NUDGE_CHECKS.has(c.id) || c.level === 'pass' || c.level === 'skip') continue;
    for (const k of c.issueKeys) if (!keys.includes(k)) keys.push(k);
  }
  const nudges = keys.slice(0, MAX_NUDGES).map((key) => {
    const asks = report.checks.filter((c) => NUDGE_CHECKS.has(c.id) && c.level !== 'pass' && c.level !== 'skip' && c.issueKeys.includes(key)).map((c) => ASK[c.id]);
    const text = `Shipshape release check for ${report.version.name} (score ${report.score}/100): ${asks.join(' Also, ')} Posted from the Shipshape agent at a teammate's request.`;
    const d = report.details?.[key];
    return d?.assigneeId && d.assignee ? { key, text, mention: { accountId: d.assigneeId, name: d.assignee } } : { key, text };
  });
  return { nudges, more: Math.max(0, keys.length - MAX_NUDGES) };
}
