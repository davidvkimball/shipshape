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
  /** Issue keys flagged per check, for "what changed since" (see changes.ts). Missing on older and sample snapshots. */
  risks?: Record<string, string[]>;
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
    risks: riskKeys(report),
  };
  const kept = history.filter((h) => h.date !== snap.date);
  return fitHistory([...kept, snap].sort((a, b) => a.date.localeCompare(b.date)).slice(-MAX_SNAPSHOTS));
}

/**
 * Forge's key-value store caps one value at 240 KiB, and a big release (60 days, up to 100 issue
 * keys per check) can pass that, after which every save would fail. Keep the history under a
 * budget: drop the issue keys from the oldest snapshots first (only recent days are compared),
 * then, if it is still too big, the oldest snapshots themselves. Scores and verdicts stay.
 */
export const HISTORY_BUDGET = 180_000;

export function fitHistory(history: Snapshot[], budget = HISTORY_BUDGET): Snapshot[] {
  const size = (h: Snapshot[]) => new TextEncoder().encode(JSON.stringify(h)).length;
  if (size(history) <= budget) return history;
  const out = history.map((h) => ({ ...h }));
  for (let i = 0; i < out.length - 1 && size(out) > budget; i++) {
    if (out[i].risks) delete out[i].risks;
  }
  while (out.length > 1 && size(out) > budget) out.shift();
  return out;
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

/** The score where Ship it starts (it also needs no failing check). */
export const SHIP_LINE = 85;
const DAY_MS = 86_400_000;
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

/**
 * "At this pace" forecast: a straight line through the last two weeks of daily scores, and the day it
 * crosses the Ship it line, compared with the release date. Nothing with fewer than three days of
 * history, or once the score is already over the line. Sample days are named when they are counted.
 */
export function paceOf(history: Snapshot[], releaseDate?: string | null): string | undefined {
  const last = history[history.length - 1];
  if (!last || last.score >= SHIP_LINE) return undefined;
  // Two weeks by date, and only snapshots of the same kind as the latest: the daily check skips the
  // Code merged check, so mixing its scores with people's checks would invent a rise or a fall.
  const from = dayNumber(last.date) - 13;
  const recent = history.filter((s) => dayNumber(s.date) >= from && Boolean(s.auto) === Boolean(last.auto));
  if (recent.length < 3) return undefined;
  const xs = recent.map((s) => dayNumber(s.date));
  const ys = recent.map((s) => s.score);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const mx = mean(xs);
  const my = mean(ys);
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (sxx === 0) return undefined;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx;
  const sample = recent.some((s) => s.sample) ? ', counting sample days' : '';
  const gap = SHIP_LINE - last.score;
  if (slope < 0.5) return `At this pace the score is ${slope > 0 ? 'barely' : 'not'} climbing${sample}: it needs ${gap} more points to reach ${SHIP_LINE}, the Ship it line.`;
  const days = Math.ceil(gap / slope);
  if (days > 90) return `At this pace (under 1 point a day${sample}) the score is more than three months from ${SHIP_LINE}, the Ship it line.`;
  const target = new Date((dayNumber(last.date) + days) * DAY_MS).toISOString().slice(0, 10);
  let line = `At this pace (about ${Math.max(1, Math.round(slope)) === 1 ? '1 point' : `${Math.round(slope)} points`} a day${sample}) the score reaches ${SHIP_LINE}, the Ship it line, around ${shortDate(target)}`;
  if (releaseDate) {
    const late = dayNumber(target) - dayNumber(releaseDate);
    const n = Math.abs(late);
    const span = `${n} day${n === 1 ? '' : 's'}`;
    line += late > 0 ? `, ${span} after the release date (${shortDate(releaseDate)})` : late < 0 ? `, ${span} before the release date (${shortDate(releaseDate)})` : ', on the release date';
  }
  return `${line}.`;
}

// ---- What changed since the last check ----

/** Checks whose issue keys are worth comparing day to day ("unfinished" and "schedule" list all open work, so they would only add noise). */
export const COMPARED_CHECKS = ['blockers', 'urgent-open', 'open-bugs', 'unmerged', 'unassigned', 'stale', 'acceptance'] as const;
/** A check flagging more than this is stored cut short, and is then not compared (it would show false changes). */
export const MAX_KEYS = 100;

/** Issue keys flagged per check. A check that passed is stored with no keys; one that did not run is left out. */
export function riskKeys(report: ReadinessReport): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of report.checks) {
    if (!(COMPARED_CHECKS as readonly string[]).includes(c.id) || c.level === 'skip') continue;
    out[c.id] = c.level === 'pass' ? [] : c.issueKeys.slice(0, MAX_KEYS);
  }
  return out;
}

export interface RiskChange {
  key: string;
  check: string;
}

export interface Changes {
  since: string; // YYYY-MM-DD of the earlier check
  scoreChange: number;
  cleared: RiskChange[];
  added: RiskChange[];
  summary: string;
}

function list(items: RiskChange[], max = 4): string {
  const shown = items.slice(0, max).map((c) => `${c.key} (${c.check})`);
  return items.length > max ? `${shown.join(', ')} and ${items.length - max} more` : shown.join(', ');
}

/**
 * What changed since the last real check on an earlier day: which issues stopped or started
 * being a risk, per check. Only checks that ran both times are compared, and sample days are ignored.
 */
/**
 * Which issues stopped or started being a risk, per compared check, between stored risk keys
 * (from riskKeys) and a newer report. Checks missing on either side, or stored cut short, are skipped.
 */
export function diffRisks(before: Record<string, string[]>, report: ReadinessReport): { cleared: RiskChange[]; added: RiskChange[] } {
  const now = riskKeys(report);
  const titles = new Map(report.checks.map((c) => [c.id, c.title]));
  const cleared: RiskChange[] = [];
  const added: RiskChange[] = [];
  for (const id of COMPARED_CHECKS) {
    const was = before[id];
    const after = now[id];
    if (!was || !after || was.length >= MAX_KEYS || after.length >= MAX_KEYS) continue;
    const check = titles.get(id) ?? id;
    for (const key of was) if (!after.includes(key)) cleared.push({ key, check });
    for (const key of after) if (!was.includes(key)) added.push({ key, check });
  }
  return { cleared, added };
}

/** "Since <label>: score up 3; cleared SHIP-7 (Owners); new SHIP-9 (Blocked work)." */
function describeChanges(label: string, scoreChange: number, cleared: RiskChange[], added: RiskChange[]): string {
  const parts: string[] = [];
  if (cleared.length) parts.push(`cleared ${list(cleared)}`);
  if (added.length) parts.push(`new ${list(added)}`);
  const score = scoreChange === 0 ? 'score unchanged' : `score ${scoreChange > 0 ? 'up' : 'down'} ${Math.abs(scoreChange)}`;
  return `Since ${label}: ${score}${parts.length ? `; ${parts.join('; ')}` : '; no risks came or went'}.`;
}

/**
 * What changed since the last real check on an earlier day: which issues stopped or started
 * being a risk, per check. Only checks that ran both times are compared, and sample days are ignored.
 */
export function changesSince(history: Snapshot[], report: ReadinessReport): Changes | null {
  const today = report.generatedAt.slice(0, 10);
  // Only a person's earlier check, at least 12 hours old: sample days and the app's daily
  // snapshots (no pull request data, and the app may see issues this user cannot) are never compared.
  const cutoff = Date.parse(report.generatedAt) - 12 * 3_600_000;
  const prev = [...history].reverse().find((h) => h.date < today && !h.sample && !h.auto && h.risks && Date.parse(h.at) <= cutoff);
  if (!prev?.risks) return null;
  const { cleared, added } = diffRisks(prev.risks, report);
  const scoreChange = report.score - prev.score;
  const summary = describeChanges(shortDate(prev.date), scoreChange, cleared, added);
  return { since: prev.date, scoreChange, cleared, added, summary };
}

/**
 * What changed within one session: the page's previous check of the same release against this one.
 * `time` is the earlier check's local time ("14:05"), passed in so this stays pure.
 */
export function sessionChanges(prev: ReadinessReport, report: ReadinessReport, time: string): string | null {
  if (prev.version.id !== report.version.id) return null;
  const { cleared, added } = diffRisks(riskKeys(prev), report);
  return describeChanges(`your check at ${time}`, report.score - prev.score, cleared, added);
}
