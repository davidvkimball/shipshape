import Resolver from '@forge/resolver';
import { buildReleaseNotes } from './core/notes';
import { pickVersion } from './core/map';
import { scoreRelease } from './core/readiness';
import { getReleaseIssues, getVersions } from './jira';

async function analyse(projectKey: string, versionQuery?: string) {
  const versions = await getVersions(projectKey);
  const version = pickVersion(versions, versionQuery);
  if (!version) return { versions, error: `No release found in ${projectKey}${versionQuery ? ` matching "${versionQuery}"` : ''}.` };
  const issues = await getReleaseIssues(version.id);
  return { versions, report: scoreRelease(version, issues), notes: buildReleaseNotes(version, issues) };
}

// ---- UI resolver (Jira project page) ----

const resolver = new Resolver();

resolver.define('analyse', async ({ payload, context }) => {
  const projectKey = (payload as { projectKey?: string }).projectKey ?? (context as any)?.extension?.project?.key;
  if (!projectKey) return { error: 'Open Shipshape from a Jira project.' };
  return analyse(projectKey, (payload as { versionId?: string }).versionId);
});

export const handler = resolver.getDefinitions();

// ---- Rovo agent actions ----

interface ActionPayload {
  projectKey?: string;
  version?: string;
  context?: { jira?: { projectKey?: string } };
}

function projectFrom(payload: ActionPayload): string | undefined {
  return payload.projectKey?.trim().toUpperCase() || payload.context?.jira?.projectKey;
}

export async function checkReadiness(payload: ActionPayload) {
  const projectKey = projectFrom(payload);
  if (!projectKey) return { error: 'Ask the user which Jira project key to check (for example SHIP).' };
  const result = await analyse(projectKey, payload.version);
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  const { report } = result;
  return {
    release: report.version.name,
    releaseDate: report.version.releaseDate,
    score: report.score,
    verdict: report.verdict,
    headline: report.headline,
    totals: report.totals,
    checks: report.checks.map(({ title, level, detail, issueKeys }) => ({ title, level, detail, issueKeys })),
  };
}

export async function draftReleaseNotes(payload: ActionPayload) {
  const projectKey = projectFrom(payload);
  if (!projectKey) return { error: 'Ask the user which Jira project key to use (for example SHIP).' };
  const result = await analyse(projectKey, payload.version);
  if ('error' in result) return { error: result.error, availableReleases: result.versions.map((v) => v.name) };
  return { release: result.report.version.name, markdown: result.notes.markdown, skippedIssueKeys: result.notes.skipped };
}
