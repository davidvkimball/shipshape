import type { ReadinessReport, Verdict } from './types';

export interface Snapshot {
  date: string; // YYYY-MM-DD
  at: string; // ISO time of the check
  score: number;
  verdict: Verdict;
  done: number;
  issues: number;
}

export interface Trend {
  firstDate: string;
  firstScore: number;
  change: number;
  summary: string;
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
  return { firstDate: first.date, firstScore: first.score, change, summary };
}
