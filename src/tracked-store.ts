import { kvs } from '@forge/kvs';

/** Releases someone has checked, so the daily scheduled check knows what to snapshot. */
export interface TrackedRelease {
  projectKey: string;
  versionId: string;
  /** Daily runs in a row that failed (for example the app cannot see the project). */
  failures?: number;
}

const KEY = 'tracked-releases';
/** Keeps the daily run well inside its time limit. */
export const MAX_TRACKED = 25;

export async function getTracked(): Promise<TrackedRelease[]> {
  return (((await kvs.get(KEY)) as TrackedRelease[] | undefined) ?? []).filter((t) => t && t.projectKey && t.versionId);
}

export async function setTracked(list: TrackedRelease[]): Promise<void> {
  await kvs.set(KEY, list.slice(0, MAX_TRACKED));
}

/** Most recently checked first. Storage problems never block a check. */
export async function trackRelease(projectKey: string, versionId: string): Promise<void> {
  try {
    const list = await getTracked();
    if (list[0]?.projectKey === projectKey && list[0]?.versionId === versionId) return;
    await setTracked([{ projectKey, versionId }, ...list.filter((t) => !(t.projectKey === projectKey && t.versionId === versionId))]);
  } catch (e) {
    console.warn('Could not track release for the daily check', e);
  }
}
