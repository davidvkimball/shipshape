import { kvs } from '@forge/kvs';
import { addSnapshot, type Snapshot } from './core/history';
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
