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
}
