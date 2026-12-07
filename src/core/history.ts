import type { ReadinessReport, Verdict } from './types';

export interface Snapshot {
  date: string; // YYYY-MM-DD
  at: string; // ISO time of the check
  score: number;
  verdict: Verdict;
  done: number;
  issues: number;
  /** Made up when the sample release is created, so a new site's History tab is not empty. Labelled in the UI. */
  sample?: boolean;
  /** Recorded by the daily scheduled check (as the app, no pull request data) rather than by a person. */
  auto?: boolean;
}

export interface Trend {
  firstDate: string;
  firstScore: number;
  change: number;
  summary: string;
  /** True when the trend starts from sample history rather than real checks. */
  fromSample: boolean;
}

/**
 * Sample history for the sample release: a few earlier days, scores climbing, each marked sample.
 * Only used when the release has no history yet; real checks replace a sample day if they share a date.
 */
export function sampleHistory(today: Date, issues: number): Snapshot[] {
  const scores = [14, 21, 26, 33];
  const done = [2, 3, 4, 5];
  return scores.map((score, i) => {
    const d = new Date(today.getTime() - (scores.length - i) * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    return { date, at: `${date}T17:00:00.000Z`, score, verdict: 'hold' as Verdict, done: Math.min(done[i], issues), issues, sample: true };
  });
}

export const MAX_SNAPSHOTS = 60;

/** Add today's result, keeping one snapshot per day (the latest wins). */
export function addSnapshot(history: Snapshot[], report: ReadinessReport): Snapshot[] {
  const snap: Snapshot = {
    date: report.generatedAt.slice(0, 10),
    at: report.generatedAt,
    score: report.score,
    verdict: report.verdict,
    done: report.totals.done,
    issues: report.totals.issues,
  };
  const kept = history.filter((h) => h.date !== snap.date);
  return [...kept, snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_SNAPSHOTS);
}

function shortDate(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [, m, d] = iso.split('-').map(Number);
  return `${months[m - 1]} ${d}`;
}

/** Compare the latest snapshot with the earliest one we have. */
export function trendOf(history: Snapshot[]): Trend | null {
  if (history.length < 2) return null;
  const first = history[0];
  const last = history[history.length - 1];
  const change = last.score - first.score;
  const since = shortDate(first.date);
  let summary: string;
  if (change > 0) summary = `Up ${change} points since ${since} (${first.score} to ${last.score}).`;
  else if (change < 0) summary = `Down ${-change} points since ${since} (${first.score} to ${last.score}).`;
  else summary = `Flat at ${last.score} since ${since}.`;
  const fromSample = Boolean(first.sample);
  if (fromSample) summary = `${summary.slice(0, -1)}, counting sample days.`;
  return { firstDate: first.date, firstScore: first.score, change, summary, fromSample };
}
