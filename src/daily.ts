import { getReleaseIssues, getVersions } from './jira';
import { getConfig } from './config-store';
import { codeCheckSkipReason, scoreRelease } from './core/readiness';
import { recordDailySnapshot } from './history-store';
import { getTracked, setTracked, type TrackedRelease } from './tracked-store';

/** Scheduled triggers stop at 55 s by default; stop starting new releases well before that. */
const BUDGET_MS = 40_000;
/** Stop tracking a release after this many failed days in a row (the app cannot see it). */
const MAX_FAILURES = 7;

/**
 * Once a day, as the app: snapshot every unreleased release someone has checked, so the History
 * tab fills in on days nobody opens it. Released, archived or deleted releases stop being tracked.
 * Pull request data needs the user, so these snapshots skip the Code merged check and are marked auto.
 */
export async function dailySnapshots(_event?: unknown, _context?: unknown, now = () => Date.now()) {
  const started = now();
  const tracked = await getTracked();
  const done: TrackedRelease[] = [];
  let rest: TrackedRelease[] = [];
  let recorded = 0;
  for (let i = 0; i < tracked.length; i++) {
    const t = tracked[i];
    if (now() - started > BUDGET_MS) {
      rest = tracked.slice(i);
      break;
    }
    try {
      const version = (await getVersions(t.projectKey, 'app')).find((v) => v.id === t.versionId);
      if (!version || version.released) continue; // shipped, archived or gone: stop tracking
      done.push({ projectKey: t.projectKey, versionId: t.versionId });
      const [issues, config] = await Promise.all([getReleaseIssues(version.id, 'app'), getConfig(t.projectKey)]);
      const report = scoreRelease(version, issues, { config, codeCheckSkipped: codeCheckSkipReason(issues) });
      if (await recordDailySnapshot(t.projectKey, report)) recorded++;
    } catch (e) {
      // The app may not see a project (permissions); keep it for a while, a person's check still works.
      const failures = (t.failures ?? 0) + 1;
      if (failures < MAX_FAILURES) done.push({ ...t, failures });
      console.warn(`Daily snapshot failed for ${t.projectKey} ${t.versionId}`, e instanceof Error ? e.message.slice(0, 300) : e);
    }
  }
  // Releases not reached today go first tomorrow, so a long list never skips the same tail every day.
  const keep = [...rest, ...done];
  // Releases checked by a person while this ran may have been added; merge rather than overwrite.
  const latest = await getTracked();
  const known = new Set(tracked.map((t) => `${t.projectKey}:${t.versionId}`));
  await setTracked([...latest.filter((t) => !known.has(`${t.projectKey}:${t.versionId}`)), ...keep]);
  return { recorded, tracked: keep.length };
}
