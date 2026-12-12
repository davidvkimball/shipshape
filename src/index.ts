import Resolver from '@forge/resolver';
import { buildReleaseNotes } from './core/notes';
import { pickVersion } from './core/map';
import { codeCheckSkipReason, fastestPath, issueRole, pathSummary, scoreRelease, scoreRules } from './core/readiness';
import { paceOf, trendOf } from './core/history';
import { changesSince } from './core/history';
import { addComment, findRecentReleaseProject, getIssueFixVersions, getIssueRelease, getReleaseIssues, getVersions, moveToRelease } from './jira';
import { nextRelease, planCuts } from './core/cutlist';
import { planNudges } from './core/nudge';
import { recordSnapshot, seedSampleHistory } from './history-store';
import { getPullRequestStatuses } from './teamwork-graph';
import { createPage } from './confluence';
import { canAdminister, getConfig, saveConfig } from './config-store';
import { validateConfigInput } from './core/config';
import { markdownToStorage, titleFrom, withoutTitle } from './core/storage-format';
import { mapIssue } from './core/map';
import { kvs } from '@forge/kvs';
import { emptyProgress, seedSampleRelease, type SeedProgress } from './core/seed';
import { SAMPLE_ISSUES, SAMPLE_VERSION } from './core/sample-release';
import { forgeSeedJira } from './seed-store';
import { acquireLease } from './core/lease';
import { trackRelease } from './tracked-store';

export { dailySnapshots } from './daily';

async function analyse(projectKey: string, versionQuery?: string, cloudId?: string, accountId?: string, withCut = true) {
  const versions = await getVersions(projectKey);
  // The project exists and the user can see it: remember it for global Rovo chat.
  await rememberProject(accountId, projectKey);
  const version = pickVersion(versions, versionQuery);
  if (!version) return { versions, noRelease: versions.length === 0, error: `No release found in ${projectKey}${versionQuery ? ` matching "${versionQuery}"` : ''}.` };
  const [issues, config] = await Promise.all([getReleaseIssues(version.id), getConfig(projectKey)]);
  const pullRequests = await getPullRequestStatuses(cloudId, issues);
  const options = { config, pullRequests, codeCheckSkipped: pullRequests ? undefined : codeCheckSkipReason(issues) };
  const report = scoreRelease(version, issues, options);
  const history = await recordSnapshot(projectKey, report);
  // Unreleased releases someone looks at get a daily snapshot from the scheduled check.
  if (!version.released) await trackRelease(projectKey, version.id);
  // The scope cut as one read-only line for the page (the agent action does the moving). Small budget: this runs on every page load.
  // Agent actions skip it (withCut false): none of them shows this line, and plan-scope-cut runs its own, larger search.
  const plan = !withCut || version.released || report.verdict === 'ship' ? undefined : planCuts(scoreRelease, version, issues, options, 3000);
  const target = plan?.improvesVerdict ? nextRelease(version, versions) : undefined;
  const cut = plan?.improvesVerdict
    ? { verdictAfter: plan.verdictAfter, scoreAfter: plan.scoreAfter, keys: plan.cuts.map((c) => c.key), highPriority: plan.cuts.filter((c) => c.highPriority).map((c) => c.key), ...(target ? { target: target.name } : {}) }
    : undefined;
  return { versions, report, ...(cut ? { cut } : {}), notes: buildReleaseNotes(version, issues, config.skipLabels), history, trend: trendOf(history), pace: version.released ? undefined : paceOf(history, version.releaseDate), inputs: { issues, options }, changes: changesSince(history, report), path: pathSummary(fastestPath(report)), pathSteps: (() => { const f = fastestPath(report); return report.verdict === 'hold' && f.nextVerdict ? f.nextVerdict : f.shipIt ?? f.nextVerdict; })(), skipLabels: config.skipLabels };
}

// ---- UI resolver (Jira project page) ----

const resolver = new Resolver();

resolver.define('analyse', async ({ payload, context }) => {
  // Prefer the project the page is open in; the payload is only a fallback.
  const projectKey = (context as any)?.extension?.project?.key ?? (payload as { projectKey?: string }).projectKey;
  if (!projectKey) return { error: 'Open Shipshape from a Jira project.' };
  const result = await analyse(projectKey, (payload as { versionId?: string }).versionId, (context as any)?.cloudId, (context as any)?.accountId);
  // The scoring inputs are for actions on the server, not for the page.
  if ('inputs' in result) delete (result as { inputs?: unknown }).inputs;
  // The page needs names, not account ids.
  if ('report' in result && result.report?.details) {
    for (const d of Object.values(result.report.details)) delete d.assigneeId;
  }
  return result;
});

const sampleKey = (projectKey: string) => `sample-release:${projectKey}`;
/** Time one resolver call may spend seeding before it hands back to the page (resolvers stop at about 25 s). */
const SEED_BUDGET_MS = 15_000;

// Project page, empty project: offer judges and new users a sample release.
resolver.define('sampleStatus', async ({ context }) => {
  const projectKey = (context as any)?.extension?.project?.key as string | undefined;
  if (!projectKey) return { canCreate: false };
  const saved = (await kvs.get<{ progress: SeedProgress; done: boolean }>(sampleKey(projectKey))) as { done: boolean } | undefined;
  // unfinished: an earlier run stopped partway (timeout, error), so offer to finish it even though a release now exists.
  return { canCreate: await canAdminister(projectKey), name: SAMPLE_VERSION.name, issues: SAMPLE_ISSUES.length, unfinished: saved ? !saved.done : false };
});

resolver.define('createSampleRelease', async ({ context }) => {
  const projectKey = (context as any)?.extension?.project?.key as string | undefined;
  if (!projectKey) return { error: 'Open Shipshape from a Jira project.' };
  // Creating releases needs project admin rights in Jira anyway; say so up front.
  if (!(await canAdminister(projectKey))) return { error: 'Only project admins can create the sample release.' };
  // UI resolvers have about 25 seconds, and seeding makes around 40 Jira calls, so each call
  // does what fits in a time budget and the page calls again until done. Progress lives in
  // storage, so a resume never creates an issue twice or skips moving one.
  const key = sampleKey(projectKey);
  // One seeding run per project at a time.
  const release = await acquireLease(kvs as any, `${key}:lease`);
  if (!release) return { error: 'Another admin is creating the sample release right now. Wait a minute.' };
  const saved = (await kvs.get<{ progress: SeedProgress; done: boolean }>(key)) as { progress: SeedProgress; done: boolean } | undefined;
  const progress = saved?.progress ?? emptyProgress();
  try {
    const r = await seedSampleRelease(forgeSeedJira, projectKey, {
      sample: { version: SAMPLE_VERSION, issues: SAMPLE_ISSUES },
      openBlockers: (issue) => mapIssue(issue).openBlockers,
      accountId: (context as any)?.accountId,
      progress,
      deadline: Date.now() + SEED_BUDGET_MS,
      // Saved after every step, so a run cut off by the resolver time limit loses nothing.
      onStep: (p) => kvs.set(key, { progress: p, done: false }),
    });
    await kvs.set(key, { progress: r.progress, done: r.done });
    // A new site has no history, so the History tab would be empty: add labelled sample days.
    if (r.done && r.versionId) await seedSampleHistory(projectKey, r.versionId, SAMPLE_ISSUES.length);
    const { progress: _omit, ...rest } = r;
    // The blocked sample issue, so the page can point a new visitor straight at it.
    const blockedAt = SAMPLE_ISSUES.findIndex((i) => i.blockedBy);
    return { ...rest, ...(r.done && blockedAt >= 0 && r.issueKeys?.[blockedAt] ? { blockedKey: r.issueKeys[blockedAt] } : {}) };
  } catch (e) {
    // Only remember an unfinished run if it actually changed something (not, say, a failed first read).
    if (progress.versionId) await kvs.set(key, { progress, done: false });
    const message = e instanceof Error ? e.message : String(e);
    // Team-managed projects reject new versions until the Releases feature is on.
    const hint = /version|40[03]/i.test(message) ? ' If this is a team-managed project, turn on Project settings > Features > Releases first.' : '';
    return { error: `${message}${hint}` };
  } finally {
    await release().catch(() => undefined);
  }
});

// Issue panel: how does this one issue affect its release?
resolver.define('issueRole', async ({ context }) => {
  const issueKey = (context as any)?.extension?.issue?.key as string | undefined;
  if (!issueKey) return { error: 'Open Shipshape from a Jira issue.' };
  const versions = await getIssueFixVersions(issueKey);
  const version = versions.find((v) => !v.released) ?? versions[0];
  if (!version) return { noRelease: true };
  const projectKey: string = (context as any)?.extension?.project?.key ?? issueKey.split('-')[0];
  const [issues, config] = await Promise.all([getReleaseIssues(version.id), getConfig(projectKey)]);
  const pullRequests = await getPullRequestStatuses((context as any)?.cloudId, issues);
  const report = scoreRelease(version, issues, { config, pullRequests });
  return {
    release: version.name,
    score: report.score,
    verdict: report.verdict,
    headline: report.headline,
    role: issueRole(report, issueKey),
  };
});

// Project page: publish the release notes draft to a Confluence space.
resolver.define('publishNotes', async ({ payload, context }) => {
  const projectKey = (context as any)?.extension?.project?.key as string | undefined;
  if (!projectKey) return { published: false, error: 'Open Shipshape from a Jira project.' };
  // Publish exactly the draft on screen; fall back to rebuilding it for the release.
  const { spaceKey, versionId, markdown } = payload as { spaceKey?: string; versionId?: string; markdown?: string };
  return publishReleaseNotes({ spaceKey, projectKey, version: versionId, markdown }, { cloudId: (context as any)?.cloudId });
});

// Project settings page. The project always comes from the page context, never the payload.
function settingsProject(context: unknown): string | undefined {
  return (context as any)?.extension?.project?.key;
}

resolver.define('getSettings', async ({ context }) => {
  const projectKey = settingsProject(context);
  if (!projectKey) return { error: 'Open Shipshape settings from a Jira project.' };
  const [config, canEdit] = await Promise.all([getConfig(projectKey), canAdminister(projectKey)]);
  return { projectKey, config, canEdit };
});

resolver.define('saveSettings', async ({ payload, context }) => {
  const projectKey = settingsProject(context);
  if (!projectKey) return { error: 'Open Shipshape settings from a Jira project.' };
  if (!(await canAdminister(projectKey))) return { error: 'Only project admins can change Shipshape settings.' };
  const problems = validateConfigInput((payload as { config?: unknown }).config);
  if (problems.length) return { error: problems.join(' ') };
  return { projectKey, config: await saveConfig(projectKey, (payload as { config?: unknown }).config), saved: true };
});

export const handler = resolver.getDefinitions();

// ---- Rovo agent actions ----

interface ActionContext {
  cloudId?: string;
  accountId?: string;
  principal?: { accountId?: string };
}

interface ActionPayload {
  projectKey?: string;
  version?: string;
  context?: { cloudId?: string; jira?: { projectKey?: string } };
}

function projectFrom(payload: ActionPayload): string | undefined {
  return payload.projectKey?.trim().toUpperCase() || payload.context?.jira?.projectKey;
}

/** Forge passes the calling user as context.accountId or context.principal.accountId, depending on the module. */
const accountOf = (context?: { accountId?: string; principal?: { accountId?: string } }) => context?.accountId ?? context?.principal?.accountId;

const lastProjectKey = (accountId: string) => `last-project:${accountId}`;

/** Remember the project a user last checked, so global Rovo chat (no current project) can use it. */
async function rememberProject(accountId: string | undefined, projectKey: string) {
  if (!accountId) return;
  try {
    const key = lastProjectKey(accountId);
    if ((await kvs.get(key)) !== projectKey) await kvs.set(key, projectKey);
  } catch {
    // Remembering is a convenience; never fail a check over it.
  }
}

interface ResolvedProject {
  projectKey?: string;
  /** Set when the project was not named or in context, so the agent can say which one it picked. */
  projectNote?: string;
  /** Where the project came from; a remembered one that stopped working is forgotten and replaced. */
  source?: 'named' | 'last' | 'recent';
}

/**
 * The project for an agent action: the one the user named, else the one they are looking at,
 * else the one they last checked with Shipshape, else the project with the most recently
 * updated work in an unreleased version. Judges often ask from global Rovo chat.
 */
async function resolveProject(payload: ActionPayload, context?: ActionContext, skipLast = false): Promise<ResolvedProject> {
  const direct = projectFrom(payload);
  if (direct) return { projectKey: direct, source: 'named' };
  const accountId = accountOf(context);
  if (accountId && !skipLast) {
    const last = (await kvs.get(lastProjectKey(accountId)).catch(() => undefined)) as string | undefined;
    if (last) return { projectKey: last, projectNote: `No project was named, so this is ${last}, the project you last checked with Shipshape. Name another project key to switch.`, source: 'last' };
  }
  const recent = await findRecentReleaseProject().catch(() => undefined);
  if (recent) return { projectKey: recent, projectNote: `No project was named, so this is ${recent}, the project with the most recent work in an unreleased version. Name another project key to switch.`, source: 'recent' };
  return {};
}

/**
 * Resolve the project and analyse it. If the remembered project no longer works for this user
 * (deleted, access removed, no releases), forget it and fall back to the recent-work search.
 */
async function analyseFor(payload: ActionPayload, context?: ActionContext) {
  let resolved = await resolveProject(payload, context);
  if (!resolved.projectKey) return { resolved };
  const run = (projectKey: string) => analyse(projectKey, payload.version, payload.context?.cloudId ?? context?.cloudId, accountOf(context), false);
  if (resolved.source === 'last') {
    try {
      const result = await run(resolved.projectKey);
      if (!('error' in result && result.noRelease)) return { resolved, result };
    } catch (e) {
      // Forget the project only if it is gone or hidden from this user; a brief Jira error is just reported.
      if (!/\((?:401|403|404)\)/.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    const accountId = accountOf(context);
    if (accountId) await kvs.delete(lastProjectKey(accountId)).catch(() => undefined);
    resolved = await resolveProject(payload, context, true);
    if (!resolved.projectKey) return { resolved };
  }
  return { resolved, result: await run(resolved.projectKey) };
}

export async function checkReadiness(payload: ActionPayload, context?: ActionContext) {
  const { resolved, result } = await analyseFor(payload, context);
  const { projectKey, projectNote } = resolved;
  if (!result) return { error: 'Ask the user which Jira project key to check (for example SHIP).' };
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  const { report } = result;
  return {
    projectKey,
    ...(projectNote ? { projectNote } : {}),
    release: report.version.name,
    releaseDate: report.version.releaseDate,
    score: report.score,
    verdict: report.verdict,
    headline: report.headline,
    trend: result.trend?.summary ?? 'First check for this release, no trend yet.',
    ...(result.pace ? { pace: result.pace } : {}),
    sinceLastCheck: result.changes?.summary ?? 'No earlier check on another day to compare with.',
    totals: report.totals,
    checks: report.checks.filter((c) => c.level !== 'skip').map(({ title, level, detail, issueKeys, penalty }) => ({ title, level, detail, issueKeys, pointsAtStake: penalty })),
    fastestPath: result.path ?? 'Every check that costs points already passes.',
    howScored: scoreRules().join(' '),
    // Owner, status and blockers of each flagged issue, so next steps can name who should act.
    issues: Object.fromEntries(Object.entries(report.details ?? {}).map(([k, d]) => [k, { summary: d.summary, status: d.status, assignee: d.assignee ?? 'unassigned', priority: d.priority, ...(d.blockedBy.length ? { blockedBy: d.blockedBy } : {}), ...(report.blocking?.[k]?.length ? { blocks: report.blocking[k] } : {}) }])),
    notChecked: report.checks.filter((c) => c.level === 'skip').map(({ title, detail }) => ({ title, detail })),
  };
}

export async function draftReleaseNotes(payload: ActionPayload, context?: ActionContext) {
  const { resolved, result } = await analyseFor(payload, context);
  const { projectKey, projectNote } = resolved;
  if (!result) return { error: 'Ask the user which Jira project key to use (for example SHIP).' };
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  return { projectKey, ...(projectNote ? { projectNote } : {}), release: result.report.version.name, markdown: result.notes.markdown, skippedIssueKeys: result.notes.skipped };
}

interface PublishPayload extends ActionPayload {
  spaceKey?: string;
  markdown?: string;
  title?: string;
}

export async function publishReleaseNotes(payload: PublishPayload, context?: ActionContext) {
  // Personal space keys start with "~" and are case sensitive.
  const rawSpace = payload.spaceKey?.trim();
  const spaceKey = rawSpace?.startsWith('~') ? rawSpace : rawSpace?.toUpperCase();
  if (!spaceKey) return { error: 'Ask the user which Confluence space key to publish to (for example ENG).' };

  let markdown = payload.markdown?.trim();
  let fallbackTitle = 'Release notes';
  let projectNote: string | undefined;
  if (!markdown) {
    const { resolved, result } = await analyseFor(payload, context);
    if (!result) return { error: 'Ask the user which Jira project the release is in, or pass the notes as markdown.' };
    projectNote = resolved.projectNote;
    if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
    markdown = result.notes.markdown;
    fallbackTitle = result.notes.title;
  }

  const title = (payload.title?.trim() || titleFrom(markdown, fallbackTitle)).slice(0, 255);
  try {
    const page = await createPage(spaceKey, title, markdownToStorage(withoutTitle(markdown)));
    return { published: true, title: page.title, url: page.url, ...(projectNote ? { projectNote } : {}) };
  } catch (e) {
    return { published: false, error: e instanceof Error ? e.message : String(e) };
  }
}

interface NudgePayload extends ActionPayload {
  /** The confirmationToken from the preview, passed only after the user has read it and agreed. */
  confirmationToken?: string;
}

interface StoredNudges {
  accountId?: string;
  release: string;
  nudges: { key: string; text: string; mention?: { accountId: string; name: string } }[];
  until: number;
}

const NUDGE_TTL_MS = 15 * 60_000;
const nudgeKey = (token: string) => `nudge-preview:${token}`;
const newToken = () => (globalThis.crypto?.randomUUID?.() ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`).replace(/[^\w-]/g, '');

/**
 * Comments on the issues holding a release back, in two calls. The first only builds a preview and
 * stores exactly those comments under a one-time token. The second, with that token, posts the
 * stored comments (never a fresh plan) and spends the token first, so a repeated yes posts nothing.
 */
export async function nudgeReleaseRisks(payload: NudgePayload, context?: ActionContext) {
  const token = payload.confirmationToken?.trim();
  if (token) {
    const key = nudgeKey(token);
    const stored = (await kvs.get(key)) as StoredNudges | undefined;
    if (!stored || stored.until < Date.now()) return { error: 'That preview has expired or was already posted. Run the nudge again for a fresh preview and ask the user again.' };
    if (stored.accountId && accountOf(context) && stored.accountId !== accountOf(context)) return { error: 'That preview belongs to another user. Run the nudge again for a fresh preview.' };
    await kvs.delete(key);
    const posted: string[] = [];
    const failed: { key: string; error: string }[] = [];
    for (const n of stored.nudges) {
      try {
        await addComment(n.key, n.text, n.mention);
        posted.push(n.key);
      } catch (e) {
        failed.push({ key: n.key, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    return { release: stored.release, posted, failed };
  }

  const { resolved, result } = await analyseFor(payload, context);
  const { projectKey, projectNote } = resolved;
  if (!result) return { error: 'Ask the user which Jira project key to use (for example SHIP).' };
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  const { nudges, more } = planNudges(result.report);
  const release = result.report.version.name;
  if (nudges.length === 0) return { release, posted: [], message: 'Nothing to nudge: no issue is blocked, unowned, stale, unmerged or high priority and open.' };
  const confirmationToken = newToken();
  await kvs.set(nudgeKey(confirmationToken), { accountId: accountOf(context), release, nudges, until: Date.now() + NUDGE_TTL_MS } satisfies StoredNudges);
  return {
    projectKey,
    ...(projectNote ? { projectNote } : {}),
    release,
    // Shown to the user before anything is posted: who gets @mentioned, never their account id.
    preview: nudges.map((n) => ({ key: n.key, text: n.mention ? `@${n.mention.name} ${n.text}` : n.text })),
    notIncluded: more,
    confirmationToken,
    needsConfirmation: 'Nothing is posted yet. Show the user every comment above and ask. Only if they agree, call again with this confirmationToken. It works once and expires in 15 minutes.',
  };
}

// ---- Rovo action: the cut list ----

interface CutPayload extends ActionPayload {
  /** The confirmationToken from the preview, passed only after the user has read it and agreed. */
  confirmationToken?: string;
}

interface StoredCuts {
  accountId?: string;
  projectKey: string;
  release: { id: string; name: string };
  target?: { id: string; name: string };
  keys: string[];
  until: number;
}

const cutKey = (token: string) => `cut-preview:${token}`;

/**
 * Which open issues to move to the next release so this one can ship: a preview first (nothing
 * changes), stored under a one-time token; the second call, with that token, moves exactly the
 * previewed issues and spends the token first, so a repeated yes moves nothing more.
 */
export async function planScopeCut(payload: CutPayload, context?: ActionContext) {
  const token = payload.confirmationToken?.trim();
  if (token) {
    const key = cutKey(token);
    const stored = (await kvs.get(key)) as StoredCuts | undefined;
    if (!stored || stored.until < Date.now()) return { error: 'That preview has expired or was already applied. Run the cut list again for a fresh preview and ask the user again.' };
    if (stored.accountId && accountOf(context) && stored.accountId !== accountOf(context)) return { error: 'That preview belongs to another user. Run the cut list again for a fresh preview.' };
    await kvs.delete(key);
    // Up to 15 minutes may have passed: check the target and every issue again before moving it.
    if (stored.target) {
      const now = (await getVersions(stored.projectKey)).find((v) => v.id === stored.target!.id);
      if (!now || now.released) return { error: `${stored.target.name} has since been released or removed, so nothing was moved. Run the cut list again for a fresh preview.` };
    }
    const moved: string[] = [];
    const skipped: { key: string; reason: string }[] = [];
    const failed: { key: string; error: string }[] = [];
    for (const k of stored.keys) {
      try {
        const issue = await getIssueRelease(k);
        if (!issue.fixVersionIds.includes(stored.release.id)) {
          skipped.push({ key: k, reason: `no longer in ${stored.release.name}` });
          continue;
        }
        if (issue.done) {
          skipped.push({ key: k, reason: 'done since the preview, so it stays in the release' });
          continue;
        }
        await moveToRelease(k, stored.release.id, stored.target?.id);
        moved.push(k);
      } catch (e) {
        failed.push({ key: k, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    return { release: stored.release.name, movedTo: stored.target?.name ?? 'no release (back to the backlog)', moved, skipped, failed };
  }

  const { resolved, result } = await analyseFor(payload, context);
  const { projectKey, projectNote } = resolved;
  if (!result || !projectKey) return { error: 'Ask the user which Jira project key to use (for example SHIP).' };
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  const version = result.report.version;
  if (version.released) return { error: `${version.name} is already released; there is nothing to cut.` };
  // The same inputs the score used, so every number in the preview matches the page.
  const plan = planCuts(scoreRelease, version, result.inputs.issues, result.inputs.options);
  const target = nextRelease(version, result.versions);
  const base = {
    projectKey,
    ...(projectNote ? { projectNote } : {}),
    release: version.name,
    scoreBefore: plan.scoreBefore,
    verdictBefore: plan.verdictBefore,
    ...(plan.keptForDependents.length ? { keptForDependents: plan.keptForDependents, keptNote: 'Not proposed: other open work in this release is blocked by these, so moving them alone would ship the dependent work without them.' } : {}),
  };
  if (plan.verdictBefore === 'ship') return { ...base, cuts: [], message: 'Already Ship it: nothing needs to move.' };
  // Only a better verdict is worth moving work for; otherwise point at what has to be fixed.
  if (!plan.improvesVerdict) {
    return {
      ...base,
      cuts: [],
      message: `Moving issues out would not change the ${plan.verdictBefore === 'hold' ? 'Hold' : 'Almost'} verdict (what holds it back is work that should not be moved, or has to be fixed in place). Fix these instead.`,
      ...(result.path ? { fastestPath: result.path } : {}),
      ...(plan.cutShort ? { cutShort: 'The release is large, so the search stopped early.' } : {}),
    };
  }
  const confirmationToken = newToken();
  await kvs.set(cutKey(confirmationToken), { accountId: accountOf(context), projectKey, release: { id: version.id, name: version.name }, ...(target ? { target: { id: target.id, name: target.name } } : {}), keys: plan.cuts.map((c) => c.key), until: Date.now() + NUDGE_TTL_MS } satisfies StoredCuts);
  return {
    ...base,
    cuts: plan.cuts.map((c) => ({ key: c.key, summary: c.summary, priority: c.priority, ...(c.highPriority ? { highPriority: true } : {}), why: c.why, scoreAfter: c.scoreAfter })),
    scoreAfter: plan.scoreAfter,
    verdictAfter: plan.verdictAfter,
    reachesShipIt: plan.reachesShip,
    ...(plan.cutShort ? { cutShort: 'The release is large, so the search stopped early; there may be a shorter list.' } : {}),
    moveTo: target ? target.name : 'no later release exists, so the issues would leave this release without a new one (back to the backlog)',
    confirmationToken,
    needsConfirmation: 'Nothing has moved yet. Show the user every issue above, where it would go, and the score before and after; point out any highPriority issue. Only if they agree, call again with this confirmationToken. It works once and expires in 15 minutes.',
  };
}
