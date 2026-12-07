// Plain shapes the core logic works on. Jira responses are mapped into these
// in src/jira.ts so the scoring and notes code stays pure and easy to test.

export type StatusCategory = 'new' | 'indeterminate' | 'done';

export interface ReleaseIssue {
  key: string;
  /** Numeric Jira issue id, used to build the Teamwork Graph ARI. */
  id?: string;
  summary: string;
  type: string;
  status: string;
  statusCategory: StatusCategory;
  priority: string;
  assignee: string | null;
  /** Atlassian account id of the assignee, for @mentions in nudges. */
  assigneeId?: string | null;
  updated: string; // ISO date
  descriptionText: string;
  labels: string[];
  /** Keys of issues this one "is blocked by" that are not done yet. */
  openBlockers: string[];
}

export interface ReleaseVersion {
  id: string;
  name: string;
  releaseDate: string | null; // YYYY-MM-DD
  released: boolean;
}

/** skip: the check could not run here (it costs nothing and says why). */
export type CheckLevel = 'pass' | 'warn' | 'fail' | 'skip';

export interface CheckResult {
  id: string;
  title: string;
  level: CheckLevel;
  detail: string;
  issueKeys: string[];
  penalty: number;
}

export type Verdict = 'ship' | 'almost' | 'hold';

export interface ReadinessReport {
  version: ReleaseVersion;
  score: number;
  verdict: Verdict;
  headline: string;
  totals: { issues: number; done: number; inProgress: number; todo: number };
  checks: CheckResult[];
  generatedAt: string;
  /** The issues behind failing or watched checks, so the agent can name owners and blockers (at most 40). */
  details?: Record<string, IssueDetail>;
  /** Open issue key -> the open issues in this release it is blocking. */
  blocking?: Record<string, string[]>;
}

export interface IssueDetail {
  summary: string;
  status: string;
  assignee: string | null;
  assigneeId?: string | null;
  priority: string;
  /** Open issues this one is waiting on. */
  blockedBy: string[];
}
