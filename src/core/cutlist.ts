// The cut list: which open issues to move to the next release so this one can ship on time.
// Pure: re-scores the release without each candidate (the same scoreRelease the page uses) and
// keeps the cuts that raise the score most. src/index.ts previews the plan and moves the issues.
// Type-only imports, so Node can run this file directly in tests (as the other core modules do).
import type { ReadinessOptions } from './readiness';
import type { ReadinessReport, ReleaseIssue, ReleaseVersion, Verdict } from './types';

export const MAX_CUTS = 5;
/** Never proposed: work this urgent is a scope decision for people, not a suggestion. */
const NEVER_CUT = new Set(['highest', 'blocker', 'critical']);
const PRIORITY_RANK: Record<string, number> = { lowest: 0, low: 1, minor: 1, medium: 2, major: 3, high: 4 };

export interface Cut {
  key: string;
  summary: string;
  priority: string;
  /** High priority work: the agent should point this out before anyone agrees. */
  highPriority: boolean;
  /** The checks this issue was failing or watched in, in words. */
  why: string[];
  /** The score after this cut and every cut before it. */
  scoreAfter: number;
}

export interface CutPlan {
  scoreBefore: number;
  verdictBefore: Verdict;
  cuts: Cut[];
  scoreAfter: number;
  verdictAfter: Verdict;
  /** True when the cuts reach Ship it. */
  reachesShip: boolean;
  /** Open issues left out because other open work in the release depends on them. */
  keptForDependents: string[];
}

type Score = (version: ReleaseVersion, issues: ReleaseIssue[], options?: ReadinessOptions) => ReadinessReport;

/**
 * Greedy: each round, try moving every remaining candidate out and keep the one that raises the
 * score most (ties: lower priority first, then the issue flagged by more checks). Stops at Ship it,
 * after MAX_CUTS, or when no cut helps. An issue another open issue in the release is blocked by
 * is never cut alone: that would ship the dependent work without what it needs.
 */
export function planCuts(score: Score, version: ReleaseVersion, issues: ReleaseIssue[], options: ReadinessOptions = {}): CutPlan {
  const start = score(version, issues, options);
  const flagged = (key: string, report: ReadinessReport) => report.checks.filter((c) => c.level !== 'pass' && c.level !== 'skip' && c.issueKeys.includes(key)).map((c) => c.title);
  let remaining = issues;
  let current = start;
  const cuts: Cut[] = [];
  const keptForDependents = new Set<string>();
  while (current.verdict !== 'ship' && cuts.length < MAX_CUTS) {
    const open = remaining.filter((i) => i.statusCategory !== 'done');
    let best: { issue: ReleaseIssue; report: ReadinessReport; rank: number; flags: number } | undefined;
    for (const issue of open) {
      if (NEVER_CUT.has(issue.priority.toLowerCase())) continue;
      if (open.some((o) => o.key !== issue.key && o.openBlockers.includes(issue.key))) {
        keptForDependents.add(issue.key);
        continue;
      }
      const report = score(version, remaining.filter((i) => i.key !== issue.key), options);
      const rank = PRIORITY_RANK[issue.priority.toLowerCase()] ?? 2;
      const flags = flagged(issue.key, current).length;
      const better = !best || report.score > best.report.score || (report.score === best.report.score && (rank < best.rank || (rank === best.rank && flags > best.flags)));
      if (better) best = { issue, report, rank, flags };
    }
    if (!best || best.report.score <= current.score) break;
    cuts.push({
      key: best.issue.key,
      summary: best.issue.summary,
      priority: best.issue.priority,
      highPriority: best.issue.priority.toLowerCase() === 'high',
      why: flagged(best.issue.key, current),
      scoreAfter: best.report.score,
    });
    remaining = remaining.filter((i) => i.key !== best!.issue.key);
    current = best.report;
  }
  // Reported only if still true at the end: open, still flagged, and other open work still waits on it.
  const left = remaining.filter((i) => i.statusCategory !== 'done');
  const stillKept = [...keptForDependents].filter((k) => left.some((i) => i.key === k) && left.some((o) => o.key !== k && o.openBlockers.includes(k)) && flagged(k, current).length > 0);
  return {
    scoreBefore: start.score,
    verdictBefore: start.verdict,
    cuts,
    scoreAfter: current.score,
    verdictAfter: current.verdict,
    reachesShip: current.verdict === 'ship',
    keptForDependents: stillKept,
  };
}

/** Where cut work goes: the next unreleased release after this one (earliest date first), or none. */
export function nextRelease(current: ReleaseVersion, versions: ReleaseVersion[]): ReleaseVersion | undefined {
  const later = versions.filter((v) => !v.released && v.id !== current.id && (!current.releaseDate || !v.releaseDate || v.releaseDate >= current.releaseDate));
  return later.sort((a, b) => (a.releaseDate ?? '9999').localeCompare(b.releaseDate ?? '9999'))[0];
}
