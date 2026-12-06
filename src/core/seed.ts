// Creates the sample release in a Jira project. Shared by the app's
// "Create a sample release" button (as the user, through Forge) and the
// `pnpm seed` script (with an API token), so both build the same data.
// Type-only imports keep this file runnable by plain Node (the seed script) and by Forge's bundler.
import type { JiraIssue } from './map';
import type { SampleIssue } from './sample-release';

/** The few Jira calls seeding needs. Each adapter builds its own URLs safely. */
export interface SeedJira {
  project(key: string): Promise<{ id: string }>;
  myself(): Promise<{ accountId: string }>;
  versions(key: string): Promise<{ id: string; name: string }[]>;
  createVersion(body: unknown): Promise<{ id: string }>;
  createIssue(body: unknown): Promise<{ key: string }>;
  transitions(issueKey: string): Promise<{ transitions: { id: string; to: { statusCategory: { key: string } } }[] }>;
  transition(issueKey: string, transitionId: string): Promise<void>;
  link(inwardKey: string, outwardKey: string): Promise<void>;
  issueLinks(issueKey: string): Promise<JiraIssue>;
  deleteLink(linkId: string): Promise<void>;
}

export interface SeedResult {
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

export interface SeedOptions {
  sample: { version: { name: string; releaseDays: number }; issues: SampleIssue[] };
  /** Open blocker keys on an issue (mapIssue(issue).openBlockers). */
  openBlockers: (issue: JiraIssue) => string[];
  now?: number;
}

export async function seedSampleRelease(jira: SeedJira, projectKey: string, options: SeedOptions): Promise<SeedResult> {
  const { version: SAMPLE_VERSION, issues: SAMPLE_ISSUES } = options.sample;
  const now = options.now ?? Date.now();
  const warnings: string[] = [];
  // Running it twice should not make a second copy.
  const existing = (await jira.versions(projectKey)).find((v) => v.name === SAMPLE_VERSION.name);
  if (existing) return { created: false, versionId: existing.id, versionName: SAMPLE_VERSION.name, issueKeys: [], warnings };

  const project = await jira.project(projectKey);
  const me = await jira.myself();
  const releaseDate = new Date(now + SAMPLE_VERSION.releaseDays * 86_400_000).toISOString().slice(0, 10);
  const version = await jira.createVersion({ name: SAMPLE_VERSION.name, projectId: Number(project.id), releaseDate });

  const keys = new Map<string, string>();
  for (const s of SAMPLE_ISSUES) {
    const created = await jira.createIssue({
      fields: {
        project: { key: projectKey },
        issuetype: { name: s.type },
        summary: s.summary,
        description: doc(s.description),
        priority: { name: s.priority },
        labels: s.labels ?? [],
        fixVersions: [{ id: version.id }],
        // Explicit null so the project's default assignee does not kick in.
        assignee: s.unassigned ? null : { accountId: me.accountId },
      },
    });
    keys.set(s.ref, created.key);
    if (s.state !== 'todo') {
      const target = s.state === 'done' ? 'done' : 'indeterminate';
      const { transitions } = await jira.transitions(created.key);
      const t = transitions.find((x) => x.to.statusCategory.key === target);
      if (t) await jira.transition(created.key, t.id);
      else warnings.push(`No transition to ${target === 'done' ? 'Done' : 'In Progress'} for ${created.key}; move it by hand.`);
    }
  }

  // Jira's link direction in the API is easy to get backwards, so create the
  // link, read it back, and flip it if the blocker landed on the wrong side.
  for (const s of SAMPLE_ISSUES.filter((i) => i.blockedBy)) {
    const blocked = keys.get(s.ref)!;
    const blocker = keys.get(s.blockedBy!)!;
    const read = async () => {
      const issue = await jira.issueLinks(blocked);
      return { issue, blockers: options.openBlockers(issue) };
    };
    await jira.link(blocked, blocker);
    let check = await read();
    if (!check.blockers.includes(blocker)) {
      const linkId = (check.issue.fields.issuelinks as ({ id?: string } & object)[] | undefined)?.[0]?.id;
      if (linkId) await jira.deleteLink(linkId);
      await jira.link(blocker, blocked);
      check = await read();
    }
    if (!check.blockers.includes(blocker)) warnings.push(`Check that ${blocker} blocks ${blocked}.`);
  }

  return { created: true, versionId: version.id, versionName: SAMPLE_VERSION.name, issueKeys: [...keys.values()], warnings };
}
