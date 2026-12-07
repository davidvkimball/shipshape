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
  /** True when the cuts give a better verdict than now (only then is a move worth proposing). */
  improvesVerdict: boolean;
  /** Open issues left out because other open work in the release depends on them. */
  keptForDependents: string[];
  /** Set when the time budget ran out before the search finished (big releases). */
  cutShort?: boolean;
}

type Score = (version: ReleaseVersion, issues: ReleaseIssue[], options?: ReadinessOptions) => ReadinessReport;

const VERDICT_RANK: Record<Verdict, number> = { hold: 0, almost: 1, ship: 2 };
/** Checks that list every open issue: being in them says nothing about the issue itself. */
const ALL_OPEN = new Set(['unfinished', 'schedule']);

/**
 * How good a release looks, compared in order: the verdict, then fewer failing checks, then fewer
 * issue entries in failing checks, then the score. Capped checks and fail thresholds mean a cut can
 * help without moving the score (and several cuts may only pay off together), so the score alone
 * would stop too early.
 */
function standing(r: ReadinessReport): number[] {
  const failing = r.checks.filter((c) => c.level === 'fail');
  return [VERDICT_RANK[r.verdict], -failing.length, -failing.reduce((n, c) => n + c.issueKeys.length, 0), r.score];
}
const better = (a: number[], b: number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
};

/**
 * Greedy: each round, try moving every remaining candidate out and keep the one that improves the
 * release's standing most (ties: lower priority first, then the issue flagged by more checks). Stops
 * at Ship it, after MAX_CUTS, when no cut helps, or when the time budget runs out. An issue that
 * another open issue in the release is blocked by is never cut alone: that would ship the dependent
 * work without what it needs.
 */
export function planCuts(score: Score, version: ReleaseVersion, issues: ReleaseIssue[], options: ReadinessOptions = {}, budgetMs = 8000): CutPlan {
  const deadline = Date.now() + budgetMs;
  const start = score(version, issues, options);
  const flagged = (key: string, report: ReadinessReport) => report.checks.filter((c) => c.level !== 'pass' && c.level !== 'skip' && !ALL_OPEN.has(c.id) && c.issueKeys.includes(key)).map((c) => c.title);
  let remaining = issues;
  let current = start;
  const cuts: Cut[] = [];
  let cutShort = false;
  while (current.verdict !== 'ship' && cuts.length < MAX_CUTS && !cutShort) {
    const open = remaining.filter((i) => i.statusCategory !== 'done');
    let best: { issue: ReleaseIssue; report: ReadinessReport; standing: number[]; rank: number; flags: number } | undefined;
    for (const issue of open) {
      if (Date.now() > deadline) {
        cutShort = true;
        break;
      }
      if (NEVER_CUT.has((issue.priority ?? '').toLowerCase())) continue;
      if (open.some((o) => o.key !== issue.key && o.openBlockers.includes(issue.key))) continue;
      const report = score(version, remaining.filter((i) => i.key !== issue.key), options);
      const st = standing(report);
      const rank = PRIORITY_RANK[(issue.priority ?? '').toLowerCase()] ?? 2;
      const flags = flagged(issue.key, current).length;
      const wins = !best || better(st, best.standing) || (!better(best.standing, st) && (rank < best.rank || (rank === best.rank && flags > best.flags)));
      if (wins) best = { issue, report, standing: st, rank, flags };
    }
    if (cutShort || !best || !better(best.standing, standing(current))) break;
    const why = flagged(best.issue.key, current);
    cuts.push({
      key: best.issue.key,
      summary: best.issue.summary,
      priority: best.issue.priority,
      highPriority: (best.issue.priority ?? '').toLowerCase() === 'high',
      why: why.length ? why : ['Open work: fewer open issues left before the date'],
      scoreAfter: best.report.score,
    });
    remaining = remaining.filter((i) => i.key !== best!.issue.key);
    current = best.report;
  }
  // Blockers left in the release that are themselves a problem and that other open work still waits on.
  const left = remaining.filter((i) => i.statusCategory !== 'done');
  const keptForDependents = left
    .filter((i) => !NEVER_CUT.has((i.priority ?? '').toLowerCase()) && flagged(i.key, current).length > 0 && left.some((o) => o.key !== i.key && o.openBlockers.includes(i.key)))
    .map((i) => i.key);
  return {
    scoreBefore: start.score,
    verdictBefore: start.verdict,
    cuts,
    scoreAfter: current.score,
    verdictAfter: current.verdict,
    reachesShip: current.verdict === 'ship',
    improvesVerdict: VERDICT_RANK[current.verdict] > VERDICT_RANK[start.verdict],
    keptForDependents,
    ...(cutShort ? { cutShort } : {}),
  };
}

/**
 * Where cut work goes: the first unreleased release after this one in Jira's own order (the
 * versions endpoint lists them that way), skipping any dated before today. None if there is none.
 */
export function nextRelease(current: ReleaseVersion, versions: ReleaseVersion[], today = new Date().toISOString().slice(0, 10)): ReleaseVersion | undefined {
  const at = versions.findIndex((v) => v.id === current.id);
  return versions.slice(at + 1).find((v) => !v.released && (!v.releaseDate || v.releaseDate >= today) && (!current.releaseDate || !v.releaseDate || v.releaseDate > current.releaseDate));
}
