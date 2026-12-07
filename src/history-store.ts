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

/** Give a just-created sample release a labelled sample history, unless it already has real checks. */
export async function seedSampleHistory(projectKey: string, versionId: string, issues: number): Promise<void> {
  const key = keyFor(projectKey, versionId);
  try {
    const history = ((await kvs.get<Snapshot[]>(key)) ?? []) as Snapshot[];
    if (history.length > 1) return;
    const sample = sampleHistory(new Date(), issues);
    await kvs.set(key, [...sample, ...history].sort((a, b) => a.date.localeCompare(b.date)));
  } catch (e) {
    console.warn(`Could not add sample history for ${key}`, e);
  }
}
