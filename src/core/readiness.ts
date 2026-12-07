import type { ShipshapeConfig } from './config';
import type {
  CheckLevel,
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
  if (/acceptance criteria|definition of done|\bac:|given .* when .* then/s.test(t)) return true;
  return text.trim().length >= MIN_DESCRIPTION;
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
      perIssue: 15,
      cap: 30,
      failAt: 1,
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
        perIssue: 10,
        cap: 25,
        failAt: 2,
        pass: 'Every high priority item is done.',
        problem: (n) => `${plural(n, 'high priority issue is', 'high priority issues are')} not done yet.`,
      },
    ),
  );

  checks.push(
    check('open-bugs', 'Open bugs', open.filter((i) => i.type.toLowerCase() === 'bug').map((i) => i.key), {
      perIssue: 5,
      cap: 15,
      failAt: 4,
      pass: 'No open bugs are tagged to this release.',
      problem: (n) => `${plural(n, 'bug is', 'bugs are')} still open in this release.`,
    }),
  );

  checks.push(
    check('unfinished', 'Unfinished work', open.map((i) => i.key), {
      perIssue: 2,
      cap: 15,
      failAt: Math.max(4, Math.ceil(issues.length * 0.4)),
      pass: 'All work in the release is done.',
      problem: (n) => `${plural(n, 'issue is', 'issues are')} still in To Do or In Progress.`,
    }),
  );

  if (options.pullRequests) {
    checks.push(
      check('unmerged', 'Code merged', unmergedDoneIssues(issues, options.pullRequests), {
        perIssue: 8,
        cap: 20,
        failAt: 2,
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
        perIssue: 3,
        cap: 10,
        failAt: 4,
        pass: 'Every story says what "done" looks like.',
        problem: (n) => `${plural(n, 'story has', 'stories have')} no acceptance criteria, so testers have to guess.`,
      },
    ),
  );

  checks.push(
    check('unassigned', 'Owners', open.filter((i) => !i.assignee).map((i) => i.key), {
      perIssue: 3,
      cap: 10,
      failAt: 3,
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
        perIssue: 2,
        cap: 10,
        failAt: 3,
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
      penalty = 15;
      detail = `Release date ${version.releaseDate} has passed with ${plural(open.length, 'issue', 'issues')} open.`;
    } else if (!version.released && daysLeft <= 3 && share < 0.8) {
      level = 'warn';
      penalty = 8;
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
      penalty: 20,
    });
  }

  checks.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || CHECK_ORDER.indexOf(a.id) - CHECK_ORDER.indexOf(b.id));
  const score = Math.max(0, 100 - checks.reduce((sum, c) => sum + c.penalty, 0));
  const hasFail = checks.some((c) => c.level === 'fail');
  let verdict: Verdict = 'ship';
  if (score < 60 || checks.find((c) => c.id === 'blockers')?.level === 'fail') verdict = 'hold';
  else if (score < 85 || hasFail) verdict = 'almost';

  return {
    version,
    score,
    verdict,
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
}

/** What one issue contributes to the release's problems, in plain words. */
export function issueRole(report: ReadinessReport, key: string): IssueRole {
  const problems = report.checks
    .filter((c) => c.level !== 'pass' && c.level !== 'skip' && c.id !== 'schedule' && c.id !== 'unfinished' && c.issueKeys.includes(key))
    .map(({ id, title, level }) => ({ id, title, level }));
  const name = report.version.name;
  let summary: string;
  if (problems.length === 0) summary = `This issue is not holding up ${name}.`;
  else if (problems.some((p) => p.id === 'blockers')) summary = `This issue is blocked, and it is holding up ${name}.`;
  else summary = `This issue is on the risk list for ${name}: ${problems.map((p) => p.title.toLowerCase()).join(', ')}.`;
  return { key, problems, summary };
}
