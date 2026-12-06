// Creates the sample release in a Jira project. Shared by the app's
// "Create a sample release" button (as the user, through Forge) and the
// `pnpm seed` script (with an API token), so both build the same data.
// Type-only imports keep this file runnable by plain Node (the seed script) and by Forge's bundler.
import type { JiraIssue } from './map';
import type { SampleIssue } from './sample-release';

/** The few Jira calls seeding needs. Each adapter builds its own URLs safely. */
export interface SeedJira {
  project(key: string): Promise<{ id: string; issueTypes?: { name: string; subtask?: boolean }[] }>;
  myself(): Promise<{ accountId: string }>;
  versions(key: string): Promise<{ id: string; name: string; archived?: boolean }[]>;
  /** Summary, key and status category of every issue already in a release, so a half-finished run can resume. */
  issuesInVersion(versionId: string): Promise<{ key: string; summary: string; statusCategory?: string }[]>;
  createVersion(body: unknown): Promise<{ id: string }>;
  createIssue(body: unknown): Promise<{ key: string }>;
  /** Put an issue in a release after creating it, for projects whose create screen has no Fix versions field. */
  setFixVersion(issueKey: string, versionId: string): Promise<void>;
  transitions(issueKey: string): Promise<{ transitions: { id: string; to: { statusCategory: { key: string } } }[] }>;
  transition(issueKey: string, transitionId: string): Promise<void>;
  link(inwardKey: string, outwardKey: string): Promise<void>;
  issueLinks(issueKey: string): Promise<JiraIssue>;
  deleteLink(linkId: string): Promise<void>;
}

export interface SeedOptions {
  sample: { version: { name: string; releaseDays: number }; issues: SampleIssue[] };
  /** Open blocker keys on an issue (mapIssue(issue).openBlockers). */
  openBlockers: (issue: JiraIssue) => string[];
  now?: number;
  /** The signed-in user's account id (Forge resolver context). Saves a /myself call and its extra scope. */
  accountId?: string;
  /** What earlier runs already did. Updated in place; persist it between runs so a resume never duplicates. */
  progress?: SeedProgress;
  /** Stop before starting a new Jira step after this time (ms since epoch) and report done: false. */
  deadline?: number;
  /** Called after every step that changed Jira, so the caller can save progress even if the run is cut off. */
  onStep?: (progress: SeedProgress) => Promise<void>;
}

export interface SeedProgress {
  versionId?: string;
  /** Sample ref to issue key. */
  keys: Record<string, string>;
  /** Refs already moved to their status. */
  moved: string[];
  /** Refs whose blocker link is in place. */
  linked: string[];
  /** Refs created without Fix versions and not yet added to the release. */
  unplaced?: string[];
}

export function emptyProgress(): SeedProgress {
  return { keys: {}, moved: [], linked: [] };
}

export interface SeedResult {
  /** True when this run created anything (the release or missing issues). */
  created: boolean;
  versionId: string;
  versionName: string;
  issueKeys: string[];
  warnings: string[];
  /** False when the run stopped at the deadline; call again to continue. */
  done: boolean;
  progress: SeedProgress;
  /** Sample issues that exist so far, out of total. */
  made: number;
  total: number;
}

const doc = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Use the sample's issue type if the project has it, otherwise the closest one it does have. */
export function pickIssueType(wanted: string, available: { name: string; subtask?: boolean }[] | undefined): string {
  const names = (available ?? []).filter((t) => !t.subtask).map((t) => t.name);
  if (!names.length) return wanted;
  const find = (n: string) => names.find((x) => x.toLowerCase() === n.toLowerCase());
  return find(wanted) ?? find('Task') ?? find('Story') ?? names[0];
}

export async function seedSampleRelease(jira: SeedJira, projectKey: string, options: SeedOptions): Promise<SeedResult> {
  const { version: sampleVersion, issues: sampleIssues } = options.sample;
  const now = options.now ?? Date.now();
  const progress = options.progress ?? emptyProgress();
  const warnings: string[] = [];
  let created = false;
  // Every call makes at least one step of progress, so repeated calls always finish.
  let steps = 0;
  const step = async () => {
    steps++;
    if (options.onStep) await options.onStep(progress);
  };
  /** Status and field-screen errors that retrying will not fix: warn and move on instead of failing forever. */
  const permanent = (e: unknown) => /\((400|403|404)\)/.test(e instanceof Error ? e.message : String(e));
  const outOfTime = () => steps > 0 && options.deadline !== undefined && Date.now() > options.deadline;

  // Resume instead of duplicating: reuse a live release with the sample's name and only add what is missing.
  const versions = await jira.versions(projectKey);
  let version =
    versions.find((v) => v.id === progress.versionId && !v.archived) ??
    versions.find((v) => v.name === sampleVersion.name && !v.archived);
  const project = await jira.project(projectKey);
  if (!version) {
    if (versions.some((v) => v.name === sampleVersion.name)) {
      throw new Error(`An archived release is already called "${sampleVersion.name}". Unarchive it or rename it, then try again.`);
    }
    const releaseDate = new Date(now + sampleVersion.releaseDays * 86_400_000).toISOString().slice(0, 10);
    version = { ...(await jira.createVersion({ name: sampleVersion.name, projectId: Number(project.id), releaseDate })), name: sampleVersion.name };
    created = true;
  }
  if (created || progress.versionId !== version.id) {
    // A different release (new, or another live one with the sample's name): earlier progress belonged elsewhere.
    progress.versionId = version.id;
    progress.keys = {};
    progress.moved = [];
    progress.linked = [];
    progress.unplaced = [];
  }
  if (created) await step();
  const existing = created ? [] : await jira.issuesInVersion(version.id);
  const accountId = options.accountId ?? (await jira.myself()).accountId;

  const keys = new Map<string, string>(Object.entries(progress.keys));
  const result = (done: boolean): SeedResult => ({
    created,
    versionId: version!.id,
    versionName: sampleVersion.name,
    issueKeys: sampleIssues.map((s) => keys.get(s.ref)).filter((k): k is string => Boolean(k)),
    warnings,
    done,
    progress,
    made: sampleIssues.filter((s) => keys.has(s.ref)).length,
    total: sampleIssues.length,
  });

  let withPriority = true;
  let withAssignee = true;
  let withFixVersion = true;
  for (const s of sampleIssues) {
    const target = s.state === 'done' ? 'done' : s.state === 'todo' ? undefined : 'indeterminate';
    const found = keys.has(s.ref) ? undefined : existing.find((i) => i.summary === s.summary);
    if (found) {
      keys.set(s.ref, found.key);
      progress.keys[s.ref] = found.key;
      // Found by search, not by our own record: it may already be in the right status.
      if (target && found.statusCategory === target && !progress.moved.includes(s.ref)) progress.moved.push(s.ref);
    }
    if (!keys.has(s.ref)) {
      if (outOfTime()) return result(false);
      const issuetype = pickIssueType(s.type, project.issueTypes);
      const fields: Record<string, unknown> = {
        project: { key: projectKey },
        issuetype: { name: issuetype },
        summary: s.summary,
        description: doc(s.description),
        labels: s.labels ?? [],
      };
      if (withFixVersion) fields.fixVersions = [{ id: version.id }];
      // Explicit null so the project's default assignee does not kick in.
      if (withAssignee) fields.assignee = s.unassigned ? null : { accountId };
      if (withPriority) fields.priority = { name: s.priority };
      let made: { key: string } | undefined;
      for (let attempt = 0; !made; attempt++) {
        try {
          made = await jira.createIssue({ fields });
        } catch (e) {
          // The full Jira error body when the adapter kept it, so a long list of field errors is not cut off.
          const message = e instanceof Error ? ((e as Error & { detail?: string }).detail ?? e.message) : String(e);
          // Some projects leave priority or assignee off the create screen, or have no
          // "Highest"; try again without the field, once each.
          if (attempt < 3 && withPriority && /"priority"/i.test(message)) {
            withPriority = false;
            delete fields.priority;
            warnings.push('This project does not accept the sample priorities, so the sample issues use the default priority and the high priority check may not show.');
          } else if (attempt < 3 && withFixVersion && /"fixVersions"/i.test(message)) {
            // Team-managed projects and some screens refuse Fix versions on create; set it right after instead.
            withFixVersion = false;
            delete fields.fixVersions;
          } else if (attempt < 3 && withAssignee && /"assignee"/i.test(message)) {
            withAssignee = false;
            delete fields.assignee;
            warnings.push('This project would not take the sample assignees, so issues use its default assignee and the unassigned check may not show.');
          } else {
            throw e;
          }
        }
      }
      created = true;
      keys.set(s.ref, made.key);
      progress.keys[s.ref] = made.key;
      if (!withFixVersion) (progress.unplaced ??= []).push(s.ref);
      await step();
    }
    const key = keys.get(s.ref)!;
    // Recorded before the call, so a failure here is retried on resume instead of leaving a stray issue.
    if (progress.unplaced?.includes(s.ref)) {
      try {
        await jira.setFixVersion(key, version.id);
      } catch (e) {
        if (!permanent(e)) throw e;
        warnings.push(`Could not add ${key} to the release (Fix versions may be off this project's screens); add it by hand.`);
      }
      progress.unplaced = progress.unplaced.filter((r) => r !== s.ref);
      await step();
    }
    if (target && !progress.moved.includes(s.ref)) {
      if (outOfTime()) return result(false);
      const label = target === 'done' ? 'Done' : 'In Progress';
      try {
        const { transitions } = await jira.transitions(key);
        const t = transitions.find((x) => x.to.statusCategory.key === target);
        if (t) await jira.transition(key, t.id);
        else warnings.push(`No transition to ${label} for ${key}; move it by hand.`);
      } catch (e) {
        // For example a transition screen with a required field, or an issue someone deleted.
        if (!permanent(e)) throw e;
        warnings.push(`Could not move ${key} to ${label}; move it by hand.`);
      }
      progress.moved.push(s.ref);
      await step();
    }
  }

  // Jira's link direction in the API is easy to get backwards, so create the
  // link, read it back, and flip it if the blocker landed on the wrong side.
  for (const s of sampleIssues.filter((i) => i.blockedBy)) {
    if (progress.linked.includes(s.ref)) continue;
    const blocked = keys.get(s.ref);
    const blocker = s.blockedBy ? keys.get(s.blockedBy) : undefined;
    if (!blocked || !blocker) continue;
    if (outOfTime()) return result(false);
    const read = async () => {
      const issue = await jira.issueLinks(blocked);
      return { issue, blockers: options.openBlockers(issue) };
    };
    let check = await read();
    if (!check.blockers.includes(blocker)) {
      const before = new Set(((check.issue.fields.issuelinks ?? []) as { id?: string }[]).map((l) => l.id));
      await jira.link(blocked, blocker);
      check = await read();
      if (!check.blockers.includes(blocker)) {
        // Remove only the link this run just made, then make it the other way round.
        const fresh = ((check.issue.fields.issuelinks ?? []) as { id?: string }[]).find((l) => l.id && !before.has(l.id));
        if (fresh?.id) await jira.deleteLink(fresh.id);
        await jira.link(blocker, blocked);
        check = await read();
      }
      created = true;
      if (!check.blockers.includes(blocker)) warnings.push(`Check that ${blocker} blocks ${blocked}.`);
    }
    progress.linked.push(s.ref);
    await step();
  }

  return result(true);
}
