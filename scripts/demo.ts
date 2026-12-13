// Offline preview: runs the real scoring and notes code on the sample release
// and prints what the Jira page and the Rovo agent will see. No Jira needed.
import { fastestPath, pathSummary, codeCheckSkipReason, scoreRelease } from '../src/core/readiness.ts';
import { buildReleaseNotes } from '../src/core/notes.ts';
import { planNudges } from '../src/core/nudge.ts';
import { planCuts } from '../src/core/cutlist.ts';
import type { ReleaseIssue } from '../src/core/types.ts';
import { SAMPLE_ISSUES, SAMPLE_VERSION } from './sample-release.ts';

const now = new Date();
const day = 24 * 60 * 60 * 1000;
const keyOf = (ref: string) => `SHIP-${SAMPLE_ISSUES.findIndex((i) => i.ref === ref) + 1}`;

const issues: ReleaseIssue[] = SAMPLE_ISSUES.map((s) => {
  const blocker = s.blockedBy ? SAMPLE_ISSUES.find((i) => i.ref === s.blockedBy) : undefined;
  return {
    key: keyOf(s.ref),
    summary: s.summary,
    type: s.type,
    status: s.state === 'done' ? 'Done' : s.state === 'progress' ? 'In Progress' : 'To Do',
    statusCategory: s.state === 'done' ? 'done' : s.state === 'progress' ? 'indeterminate' : 'new',
    priority: s.priority,
    assignee: s.unassigned ? null : 'Sam Rivera',
    updated: new Date(now.getTime() - (s.staleDays ?? 1) * day).toISOString(),
    descriptionText: s.description,
    labels: s.labels ?? [],
    openBlockers: blocker && blocker.state !== 'done' ? [keyOf(blocker.ref)] : [],
  };
});

const releaseDate = new Date(now.getTime() + SAMPLE_VERSION.releaseDays * day).toISOString().slice(0, 10);
const version = { id: '10010', name: SAMPLE_VERSION.name, releaseDate, released: false };
// Default: what a judge sees on a fresh site with no code tool connected (Code merged is skipped).
// --github pretends a connected GitHub has linked PRs: SHIP-4 is done in Jira but its PR is still open.
const withGithub = process.argv.includes('--github');
const pullRequests = withGithub ? new Map([[keyOf('A'), ['MERGED']], [keyOf('D'), ['OPEN']]]) : undefined;
const report = scoreRelease(version, issues, { now, pullRequests, codeCheckSkipped: withGithub ? undefined : codeCheckSkipReason(issues) });
const notes = buildReleaseNotes(version, issues);

const mark = { pass: 'PASS ', warn: 'WATCH', fail: 'FIX  ', skip: 'SKIP ' } as const;
console.log(`\n${report.version.name}: ${report.verdict.toUpperCase()} ${report.score}/100`);
console.log(report.headline);
console.log(`${report.totals.done}/${report.totals.issues} done, ${report.totals.inProgress} in progress, ${report.totals.todo} to do\n`);
for (const c of report.checks) {
  console.log(`[${mark[c.level]}] ${c.title}: ${c.detail}${c.issueKeys.length ? ` (${c.issueKeys.join(', ')})` : ''}`);
}
const path = pathSummary(fastestPath(report));
if (path) console.log(`\n${path}`);
console.log(`\n${notes.markdown}`);

// What the Rovo agent's nudge action would preview (nothing is posted here).
const { nudges, more } = planNudges(report);
console.log(`Nudge preview (${nudges.length} comment${nudges.length === 1 ? '' : 's'}${more ? `, ${more} more not included` : ''}):`);
for (const n of nudges) console.log(`  ${n.key}: ${n.text}`);

// What the Rovo agent's scope cut action would preview (nothing is moved here).
const cut = planCuts(scoreRelease, version, issues, { now, pullRequests });
console.log(`\nScope cut preview: ${cut.verdictBefore.toUpperCase()} ${cut.scoreBefore} to ${cut.verdictAfter.toUpperCase()} ${cut.scoreAfter} by moving ${cut.cuts.length} issue${cut.cuts.length === 1 ? '' : 's'} to the next release:`);
for (const c of cut.cuts) console.log(`  ${c.key} (${c.priority}${c.highPriority ? ', high priority: check first' : ''}): ${c.why.join(', ')}; score after ${c.scoreAfter}`);
if (cut.keptForDependents.length) console.log(`  Kept, because other open work waits on them: ${cut.keptForDependents.join(', ')}`);
