import type { ShipshapeConfig } from './config';
import type {
  CheckLevel,
  IssueDetail,
  CheckResult,
  ReadinessReport,
  ReleaseIssue,
  ReleaseVersion,
  Verdict,
} from './types';

const DAY = 24 * 60 * 60 * 1000;
const MIN_DESCRIPTION = 40;
const HIGH_PRIORITIES = new Set(['highest', 'blocker', 'critical', 'high']);
const STORY_TYPES = new Set(['story', 'feature', 'new feature', 'improvement']);

/**
 * Points each check takes off 100: per issue, up to a cap. failAt: how many issues turn a
 * warning into a failure. Shown on the page ("How the score works"), so the score is never a black box.
 */
export const POINTS = {
  blockers: { perIssue: 15, cap: 30, failAt: 1 },
  'urgent-open': { perIssue: 10, cap: 25, failAt: 2 },
  unmerged: { perIssue: 8, cap: 20, failAt: 2 },
  'open-bugs': { perIssue: 5, cap: 15, failAt: 4 },
  acceptance: { perIssue: 3, cap: 10, failAt: 4 },
  unassigned: { perIssue: 3, cap: 10, failAt: 3 },
  stale: { perIssue: 2, cap: 10, failAt: 3 },
  unfinished: { perIssue: 2, cap: 15 },
  schedule: { late: 15, tight: 8 },
  empty: 20,
} as const;

/** The scoring rules in plain words, built from POINTS. */
export function scoreRules(): string[] {
  const r = (title: string, p: { perIssue: number; cap: number }) => `${title}: ${p.perIssue} points per issue, at most ${p.cap}.`;
  return [
    'Every release starts at 100. Each check takes points off:',
    r('Blocked work', POINTS.blockers),
    r('High priority work still open', POINTS['urgent-open']),
    r('Code merged (done in Jira, pull request still open)', POINTS.unmerged),
    r('Open bugs', POINTS['open-bugs']),
    r('Stories without acceptance criteria', POINTS.acceptance),
    r('Open issues with no owner', POINTS.unassigned),
    r('Stale open issues', POINTS.stale),
    r('Unfinished work', POINTS.unfinished),
    `Schedule: ${POINTS.schedule.late} if the release date has passed with work open, ${POINTS.schedule.tight} if it is 3 days or less away and under 80% done.`,
    'Verdict: Ship it at 85 or more with no failing check; Hold under 60 or whenever work is blocked; Almost in between.',
  ];
}

/** Most important first: this is the order checks are shown and the headline is picked. */
const CHECK_ORDER = ['blockers', 'urgent-open', 'unmerged', 'schedule', 'open-bugs', 'empty', 'unassigned', 'stale', 'acceptance', 'unfinished'];
const LEVEL_RANK: Record<CheckLevel, number> = { fail: 2, warn: 1, pass: 0, skip: -1 };

export interface ReadinessOptions {
  now?: Date;
  config?: ShipshapeConfig;
  /**
   * Linked pull request statuses per issue key from the Teamwork Graph
   * (MERGED, OPEN, DRAFT, DECLINED, UNKNOWN). Leave undefined when the graph
   * is not available: the code check is then skipped, never guessed.
   */
  pullRequests?: Map<string, string[]>;
  /** When pullRequests is undefined: show the code check as skipped with this reason (omit to leave it out). */
  codeCheckSkipped?: string;
}

/** Done in Jira, but the code is not merged: has PRs, none merged, one still open or draft. */
/** Why the code merged check could not run, in words a release manager can act on. */
export function codeCheckSkipReason(issues: ReleaseIssue[]): string {
  if (!issues.some((i) => i.statusCategory === 'done')) return 'Skipped until an issue in this release is done.';
  return 'Skipped: no pull request data came back from the Teamwork Graph. If GitHub or Bitbucket is not connected to Jira, connect it (and let an admin allow the Teamwork Graph permissions) to check that done work is merged; if it is, try again later.';
}

export function unmergedDoneIssues(issues: ReleaseIssue[], pullRequests: Map<string, string[]>): string[] {
  return issues
    .filter((i) => i.statusCategory === 'done')
    .filter((i) => {
      const prs = (pullRequests.get(i.key) ?? []).map((s) => s.toUpperCase());
      return prs.length > 0 && !prs.includes('MERGED') && prs.some((s) => s === 'OPEN' || s === 'DRAFT');
    })
    .map((i) => i.key);
}

function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / DAY);
}

function check(
  id: string,
  title: string,
  issueKeys: string[],
  opts: { perIssue: number; cap: number; failAt: number; pass: string; problem: (n: number) => string },
): CheckResult {
  const n = issueKeys.length;
  const penalty = Math.min(opts.cap, n * opts.perIssue);
  let level: CheckLevel = 'pass';
  if (n > 0) level = n >= opts.failAt ? 'fail' : 'warn';
  return { id, title, level, detail: n === 0 ? opts.pass : opts.problem(n), issueKeys, penalty: n === 0 ? 0 : penalty };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function hasAcceptanceCriteria(text: string): boolean {
  const t = text.toLowerCase();
  if (/acceptance criteria|definition of done|\bac:/.test(t)) return true;
  // "given ... when ... then", found with indexOf: a regex with two .* backtracks badly on long text.
  const g = t.indexOf('given ');
  const w = g === -1 ? -1 : t.indexOf(' when ', g + 5);
  if (w !== -1 && t.indexOf(' then', w + 5) !== -1) return true;
  // A checklist: two or more list or task items, each long enough to test.
  const items = text.split('\n').filter((l) => /^\s*(?:[-*\u2022]|\d+[.)])\s+(?:\[[ x]\]\s*)?\S.{6,}/i.test(l));
  if (items.length >= 2) return true;
  // Prose that states what must be true when it is done.
  return /\b(?:done when|must|should|so that|expected)\b/.test(t) && text.trim().length >= MIN_DESCRIPTION;
}

export function scoreRelease(
  version: ReleaseVersion,
  issues: ReleaseIssue[],
  options: ReadinessOptions = {},
): ReadinessReport {
  const now = options.now ?? new Date();
  // Defaults match DEFAULT_CONFIG in ./config (kept type-only so tests run without a bundler).
  const STALE_DAYS = options.config?.staleDays ?? 14;
  const requireAcceptance = options.config?.requireAcceptanceCriteria ?? true;
  const open = issues.filter((i) => i.statusCategory !== 'done');
  const done = issues.filter((i) => i.statusCategory === 'done');

  const checks: CheckResult[] = [];

  checks.push(
    check('blockers', 'Blocked work', open.filter((i) => i.openBlockers.length > 0).map((i) => i.key), {
      ...POINTS['blockers'],
      pass: 'Nothing in this release is waiting on another open issue.',
      problem: (n) => `${plural(n, 'issue is', 'issues are')} still blocked by open work.`,
    }),
  );

  checks.push(
    check(
      'urgent-open',
      'High priority work still open',
      open.filter((i) => HIGH_PRIORITIES.has(i.priority.toLowerCase())).map((i) => i.key),
      {
        ...POINTS['urgent-open'],
        pass: 'Every high priority item is done.',
        problem: (n) => `${plural(n, 'high priority issue is', 'high priority issues are')} not done yet.`,
      },
    ),
  );

  checks.push(
    check('open-bugs', 'Open bugs', open.filter((i) => i.type.toLowerCase() === 'bug').map((i) => i.key), {
      ...POINTS['open-bugs'],
      pass: 'No open bugs are tagged to this release.',
      problem: (n) => `${plural(n, 'bug is', 'bugs are')} still open in this release.`,
    }),
  );

  checks.push(
    check('unfinished', 'Unfinished work', open.map((i) => i.key), {
      perIssue: POINTS.unfinished.perIssue,
      cap: POINTS.unfinished.cap,
      failAt: Math.max(4, Math.ceil(issues.length * 0.4)),
      pass: 'All work in the release is done.',
      problem: (n) => `${plural(n, 'issue is', 'issues are')} still in To Do or In Progress.`,
    }),
  );

  if (options.pullRequests) {
    checks.push(
      check('unmerged', 'Code merged', unmergedDoneIssues(issues, options.pullRequests), {
        ...POINTS['unmerged'],
        pass: 'Every done issue with a linked pull request has its code merged.',
        problem: (n) => `${plural(n, 'issue is', 'issues are')} done in Jira, but the pull request is still open.`,
      }),
    );
  } else if (options.codeCheckSkipped) {
    checks.push({ id: 'unmerged', title: 'Code merged', level: 'skip', detail: options.codeCheckSkipped, issueKeys: [], penalty: 0 });
  }

  if (requireAcceptance) checks.push(
    check(
      'acceptance',
      'Clear acceptance criteria',
      issues
        .filter((i) => STORY_TYPES.has(i.type.toLowerCase()) && !hasAcceptanceCriteria(i.descriptionText))
        .map((i) => i.key),
      {
        ...POINTS['acceptance'],
        pass: 'Every story says what "done" looks like.',
        problem: (n) => `${plural(n, 'story has', 'stories have')} no acceptance criteria, so testers have to guess.`,
      },
    ),
  );

  checks.push(
    check('unassigned', 'Owners', open.filter((i) => !i.assignee).map((i) => i.key), {
      ...POINTS['unassigned'],
      pass: 'Every open issue has an owner.',
      problem: (n) => `${plural(n, 'open issue has', 'open issues have')} nobody assigned.`,
    }),
  );

  checks.push(
    check(
      'stale',
      'Stale work',
      open.filter((i) => daysBetween(new Date(i.updated), now) >= STALE_DAYS).map((i) => i.key),
      {
        ...POINTS['stale'],
        pass: `Everything open has moved in the last ${STALE_DAYS} days.`,
        problem: (n) => `${plural(n, 'open issue has', 'open issues have')} not moved in ${STALE_DAYS}+ days.`,
      },
    ),
  );

  if (version.releaseDate) {
    const due = new Date(`${version.releaseDate}T23:59:59Z`);
    const daysLeft = daysBetween(now, due);
    const share = issues.length ? done.length / issues.length : 1;
    let level: CheckLevel = 'pass';
    let detail = version.released
      ? `Released on ${version.releaseDate}.`
      : daysLeft > 0
        ? `Release date ${version.releaseDate}, ${plural(daysLeft, 'day', 'days')} away.`
        : daysLeft === 0
          ? `Release date ${version.releaseDate} is today.`
          : `Release date ${version.releaseDate} has passed, but all work is done.`;
    let penalty = 0;
    if (!version.released && daysLeft < 0 && open.length > 0) {
      level = 'fail';
      penalty = POINTS.schedule.late;
      detail = `Release date ${version.releaseDate} has passed with ${plural(open.length, 'issue', 'issues')} open.`;
    } else if (!version.released && daysLeft <= 3 && share < 0.8) {
      level = 'warn';
      penalty = POINTS.schedule.tight;
      detail = `Release date is ${daysLeft <= 0 ? 'today' : `in ${plural(daysLeft, 'day', 'days')}`} and only ${Math.round(share * 100)}% of the work is done.`;
    }
    checks.push({ id: 'schedule', title: 'Schedule', level, detail, issueKeys: level === 'pass' ? [] : open.map((i) => i.key), penalty });
  }

  if (issues.length === 0) {
    checks.push({
      id: 'empty',
      title: 'Scope',
      level: 'warn',
      detail: 'No issues are tagged with this fix version yet.',
      issueKeys: [],
      penalty: POINTS.empty,
    });
  }

  checks.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || CHECK_ORDER.indexOf(a.id) - CHECK_ORDER.indexOf(b.id));
  const score = Math.max(0, 100 - checks.reduce((sum, c) => sum + c.penalty, 0));
  const hasFail = checks.some((c) => c.level === 'fail');
  let verdict: Verdict = 'ship';
  if (score < 60 || checks.find((c) => c.id === 'blockers')?.level === 'fail') verdict = 'hold';
  else if (score < 85 || hasFail) verdict = 'almost';

  // Who and what is behind each flagged issue, so the agent can say who should act.
  const flagged = new Set(checks.filter((c) => c.level === 'fail' || c.level === 'warn').flatMap((c) => c.issueKeys));
  const blocking: Record<string, string[]> = {};
  for (const i of open) for (const b of i.openBlockers) (blocking[b] ??= []).push(i.key);
  for (const b of Object.keys(blocking)) flagged.add(b);
  const details: Record<string, IssueDetail> = {};
  // Blocked and blocking issues first, so the cap never drops the release's biggest problem.
  const involved = (i: ReleaseIssue) => (i.statusCategory !== 'done' && i.openBlockers.length > 0) || Boolean(blocking[i.key]);
  for (const i of [...issues.filter(involved), ...issues.filter((i) => !involved(i))]) {
    if (!flagged.has(i.key) || Object.keys(details).length >= 40) continue;
    // Done work is not waiting on anything any more.
    details[i.key] = { summary: i.summary, status: i.status, assignee: i.assignee, assigneeId: i.assigneeId ?? null, priority: i.priority, blockedBy: i.statusCategory === 'done' ? [] : i.openBlockers };
  }

  return {
    version,
    score,
    verdict,
    details,
    blocking,
    headline: headline(verdict, checks),
    totals: {
      issues: issues.length,
      done: done.length,
      inProgress: issues.filter((i) => i.statusCategory === 'indeterminate').length,
      todo: issues.filter((i) => i.statusCategory === 'new').length,
    },
    checks,
    generatedAt: now.toISOString(),
  };
}

function headline(verdict: Verdict, checks: CheckResult[]): string {
  // Checks arrive sorted, most important problem first.
  const worst = checks.find((c) => c.level !== 'pass' && c.level !== 'skip');
  if (verdict === 'ship') return worst ? `Ready to ship. One small thing: ${worst.detail}` : 'Ready to ship. Every check passed.';
  if (verdict === 'almost') return `Almost there. Biggest risk: ${worst?.detail ?? 'a few loose ends.'}`;
  return `Hold the release. ${worst?.detail ?? ''}`.trim();
}

export interface IssueRole {
  key: string;
  problems: { id: string; title: string; level: CheckLevel }[];
  summary: string;
  /** Issues in the release this one is blocking. */
  blocks: string[];
  /** Open issues this one waits on. */
  blockedBy: string[];
}

/** What one issue contributes to the release's problems, in plain words. */
export function issueRole(report: ReadinessReport, key: string): IssueRole {
  const problems = report.checks
    .filter((c) => c.level !== 'pass' && c.level !== 'skip' && c.id !== 'schedule' && c.id !== 'unfinished' && c.issueKeys.includes(key))
    .map(({ id, title, level }) => ({ id, title, level }));
  const name = report.version.name;
  const blocks = report.blocking?.[key] ?? [];
  const blockedBy = report.details?.[key]?.blockedBy ?? [];
  if (blocks.length) problems.unshift({ id: 'blocking', title: 'Blocking other work', level: 'fail' });
  const parts: string[] = [];
  if (problems.some((p) => p.id === 'blockers')) parts.push(blockedBy.length ? `This issue is blocked by ${blockedBy.join(', ')}, and it is holding up ${name}.` : `This issue is blocked, and it is holding up ${name}.`);
  if (blocks.length) parts.push(`This issue blocks ${blocks.join(', ')} in ${name}; finishing it unblocks the release.`);
  const rest = problems.filter((p) => p.id !== 'blockers' && p.id !== 'blocking');
  if (rest.length) parts.push(`${parts.length ? 'Also on' : 'This issue is on'} the risk list for ${name}: ${rest.map((p) => p.title.toLowerCase()).join(', ')}.`);
  const summary = parts.length ? parts.join(' ') : `This issue is not holding up ${name}.`;
  return { key, problems, summary, blocks, blockedBy };
}

export interface PathStep {
  title: string;
  points: number;
  issueKeys: string[];
}

export interface FastestPath {
  /** The verdict the steps reach, if any. */
  target: Verdict;
  steps: PathStep[];
  scoreAfter: number;
}

/** The verdict a set of remaining checks gives (same rule as scoreRelease). */
function verdictOf(checks: CheckResult[]): { score: number; verdict: Verdict } {
  const score = Math.max(0, 100 - checks.reduce((sum, c) => sum + c.penalty, 0));
  if (score < 60 || checks.some((c) => c.id === 'blockers' && c.level === 'fail')) return { score, verdict: 'hold' };
  if (score < 85 || checks.some((c) => c.level === 'fail')) return { score, verdict: 'almost' };
  return { score, verdict: 'ship' };
}

/** Checks that list all open work: finishing everything clears them, so they are a last step, not a separate job. */
const ALL_OPEN_WORK = new Set(['unfinished', 'schedule']);

/**
 * Which checks to fix to reach the next verdict and Ship it. A failing blocked-work check always
 * comes first (it holds the release at any score). For the next verdict, biggest points next; for
 * Ship it, every other failure next (any failure caps the verdict at Almost), then warnings by points.
 * Checks that list all open work come last as one step. Nothing when the release is already Ship it.
 */
export function fastestPath(report: ReadinessReport): { nextVerdict?: FastestPath; shipIt?: FastestPath } {
  if (report.verdict === 'ship') return {};
  const rank: Record<Verdict, number> = { hold: 0, almost: 1, ship: 2 };
  const active = report.checks.filter((c) => c.level === 'fail' || (c.level === 'warn' && c.penalty > 0));
  const fixable = active.filter((c) => !ALL_OPEN_WORK.has(c.id));
  const openWork = active.filter((c) => ALL_OPEN_WORK.has(c.id));
  const blockersFirst = (a: CheckResult, b: CheckResult) => Number(b.id === 'blockers' && b.level === 'fail') - Number(a.id === 'blockers' && a.level === 'fail');
  const byPoints = [...fixable].sort((a, b) => blockersFirst(a, b) || b.penalty - a.penalty);
  const failsFirst = [...fixable].sort((a, b) => blockersFirst(a, b) || Number(b.level === 'fail') - Number(a.level === 'fail') || b.penalty - a.penalty);
  const lastStep: PathStep | undefined = openWork.length
    ? { title: 'Finish the remaining open work', points: openWork.reduce((n, c) => n + c.penalty, 0), issueKeys: [...new Set(openWork.flatMap((c) => c.issueKeys))] }
    : undefined;

  // Blocked work clears when the blocking issues are done, so that step names the blockers.
  const stepFor = (c: CheckResult): PathStep => {
    if (c.id !== 'blockers') return { title: c.title, points: c.penalty, issueKeys: c.issueKeys };
    const blocked = new Set(c.issueKeys);
    const blockers = Object.entries(report.blocking ?? {})
      .filter(([, keys]) => keys.some((k) => blocked.has(k)))
      .map(([key]) => key);
    return { title: 'Finish the blocking work', points: c.penalty, issueKeys: blockers.length ? blockers : c.issueKeys };
  };

  const walk = (order: CheckResult[], reached: (v: Verdict) => boolean): FastestPath | undefined => {
    let remaining = report.checks.filter((c) => c.level !== 'pass' && c.level !== 'skip');
    const steps: PathStep[] = [];
    for (const c of order) {
      remaining = remaining.filter((r) => r.id !== c.id);
      steps.push(stepFor(c));
      const now = verdictOf(remaining);
      if (reached(now.verdict)) return { target: now.verdict, steps, scoreAfter: now.score };
    }
    if (!lastStep) return undefined;
    remaining = remaining.filter((r) => !ALL_OPEN_WORK.has(r.id));
    const now = verdictOf(remaining);
    return reached(now.verdict) ? { target: now.verdict, steps: [...steps, lastStep], scoreAfter: now.score } : undefined;
  };

  const start = rank[report.verdict];
  const nextVerdict = walk(byPoints, (v) => rank[v] > start);
  const shipIt = walk(failsFirst, (v) => v === 'ship');
  return { ...(nextVerdict ? { nextVerdict } : {}), ...(shipIt ? { shipIt } : {}) };
}

/** One line for people: "Fastest way to Almost: finish the blocking work (SHIP-3, +15), then fix owners (SHIP-2, +6), reaching 62." */
export function pathSummary(path: ReturnType<typeof fastestPath>): string | undefined {
  const label: Record<Verdict, string> = { ship: 'Ship it', almost: 'Almost', hold: 'Hold' };
  const line = (p: FastestPath) => `${p.steps.map((s) => `${/^finish /i.test(s.title) ? '' : 'fix '}${s.title.toLowerCase()} (${s.issueKeys.slice(0, 4).join(', ') || 'see the check'}${s.points ? `, +${s.points}` : ''})`).join(', then ')}, reaching ${p.scoreAfter}`;
  const parts: string[] = [];
  if (path.nextVerdict && path.nextVerdict.target !== 'ship') parts.push(`Fastest way to ${label[path.nextVerdict.target]}: ${line(path.nextVerdict)}.`);
  if (path.shipIt) parts.push(`To Ship it: ${line(path.shipIt)}.`);
  return parts.length ? parts.join(' ') : undefined;
}
