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
  /** Summary and key of every issue already in a release, so a half-finished run can resume. */
  issuesInVersion(versionId: string): Promise<{ key: string; summary: string }[]>;
  createVersion(body: unknown): Promise<{ id: string }>;
  createIssue(body: unknown): Promise<{ key: string }>;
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
}

export interface SeedResult {
  /** True when this run created anything (the release or missing issues). */
  created: boolean;
  versionId: string;
  versionName: string;
  issueKeys: string[];
  warnings: string[];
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
  const warnings: string[] = [];
  let created = false;

  // Resume instead of duplicating: reuse a live release with the sample's name and only add what is missing.
  let version = (await jira.versions(projectKey)).find((v) => v.name === sampleVersion.name && !v.archived);
  const project = await jira.project(projectKey);
  if (!version) {
    const releaseDate = new Date(now + sampleVersion.releaseDays * 86_400_000).toISOString().slice(0, 10);
    version = { ...(await jira.createVersion({ name: sampleVersion.name, projectId: Number(project.id), releaseDate })), name: sampleVersion.name };
    created = true;
  }
  const existing = version && !created ? await jira.issuesInVersion(version.id) : [];
  const me = await jira.myself();

  const keys = new Map<string, string>();
  let withPriority = true;
  for (const s of sampleIssues) {
    const already = existing.find((i) => i.summary === s.summary);
    if (already) {
      keys.set(s.ref, already.key);
      continue;
    }
    const issuetype = pickIssueType(s.type, project.issueTypes);
    const fields: Record<string, unknown> = {
      project: { key: projectKey },
      issuetype: { name: issuetype },
      summary: s.summary,
      description: doc(s.description),
      labels: s.labels ?? [],
      fixVersions: [{ id: version.id }],
      // Explicit null so the project's default assignee does not kick in.
      assignee: s.unassigned ? null : { accountId: me.accountId },
    };
    if (withPriority) fields.priority = { name: s.priority };
    let made: { key: string };
    try {
      made = await jira.createIssue({ fields });
    } catch (e) {
      // Some projects leave priority off the create screen; try once more without it.
      if (!withPriority || !/priority/i.test(e instanceof Error ? e.message : String(e))) throw e;
      withPriority = false;
      delete fields.priority;
      warnings.push('This project does not let new issues set a priority, so the sample issues use the default priority and the high priority check may not show.');
      made = await jira.createIssue({ fields });
    }
    created = true;
    keys.set(s.ref, made.key);
    if (s.state !== 'todo') {
      const target = s.state === 'done' ? 'done' : 'indeterminate';
      const { transitions } = await jira.transitions(made.key);
      const t = transitions.find((x) => x.to.statusCategory.key === target);
      if (t) await jira.transition(made.key, t.id);
      else warnings.push(`No transition to ${target === 'done' ? 'Done' : 'In Progress'} for ${made.key}; move it by hand.`);
    }
  }

  // Jira's link direction in the API is easy to get backwards, so create the
  // link, read it back, and flip it if the blocker landed on the wrong side.
  for (const s of sampleIssues.filter((i) => i.blockedBy)) {
    const blocked = keys.get(s.ref);
    const blocker = s.blockedBy ? keys.get(s.blockedBy) : undefined;
    if (!blocked || !blocker) continue;
    const read = async () => {
      const issue = await jira.issueLinks(blocked);
      return { issue, blockers: options.openBlockers(issue) };
    };
    let check = await read();
    if (check.blockers.includes(blocker)) continue;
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

  return { created, versionId: version.id, versionName: sampleVersion.name, issueKeys: [...keys.values()], warnings };
}
