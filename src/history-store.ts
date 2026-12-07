import { kvs } from '@forge/kvs';
import { addSnapshot, sampleHistory, type Snapshot } from './core/history';
import type { ReadinessReport } from './core/types';

const keyFor = (projectKey: string, versionId: string) => `history:${projectKey}:${versionId}`;

/** Save this check and return the full history. Storage problems never block the report. */
export async function recordSnapshot(projectKey: string, report: ReadinessReport): Promise<Snapshot[]> {
  const key = keyFor(projectKey, report.version.id);
  try {
    const history = ((await kvs.get<Snapshot[]>(key)) ?? []) as Snapshot[];
    const next = addSnapshot(history, report);
    await kvs.set(key, next);
    return next;
  } catch (e) {
    console.warn(`Could not save readiness history for ${key}`, e);
    return addSnapshot([], report);
  }
}

/** Give a just-created sample release a labelled sample history, only if it has no history yet. */
export async function seedSampleHistory(projectKey: string, versionId: string, issues: number): Promise<void> {
  const key = keyFor(projectKey, versionId);
  try {
    const history = ((await kvs.get<Snapshot[]>(key)) ?? []) as Snapshot[];
    // Any history at all (a real check, or samples already added): leave it alone, never mix.
    if (history.length > 0) return;
    const sample = sampleHistory(new Date(), issues);
    await kvs.set(key, [...sample, ...history].sort((a, b) => a.date.localeCompare(b.date)));
  } catch (e) {
    console.warn(`Could not add sample history for ${key}`, e);
  }
}

/**
 * The daily scheduled check: save a snapshot only if nobody checked the release today, so a
 * person's check (which can include pull request data) is never replaced by the app's.
 */
export async function recordDailySnapshot(projectKey: string, report: ReadinessReport): Promise<boolean> {
  const key = keyFor(projectKey, report.version.id);
  const history = ((await kvs.get<Snapshot[]>(key)) ?? []) as Snapshot[];
  const today = report.generatedAt.slice(0, 10);
  if (history.some((h) => h.date === today && !h.sample)) return false;
  // No risk keys: the app may see issues the next person cannot, and auto days are never compared.
  const next = addSnapshot(history, report).map((h) => (h.date === today ? { ...h, auto: true, risks: undefined } : h));
  // Re-read just before writing, so a person's check that landed meanwhile is never replaced.
  const fresh = ((await kvs.get<Snapshot[]>(key)) ?? []) as Snapshot[];
  if (fresh.some((h) => h.date === today && !h.sample)) return false;
  await kvs.set(key, next);
  return true;
}
