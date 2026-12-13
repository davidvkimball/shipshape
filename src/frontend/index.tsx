import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  LineChart,
  Link,
  List,
  ListItem,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { issueUrl, searchUrl } from '../core/links';
import { scoreRules, type FastestPath } from '../core/readiness';
import type { CheckResult, ReadinessReport, ReleaseVersion, Verdict } from '../core/types';
import type { ReleaseNotes } from '../core/notes';
import type { Snapshot, Trend } from '../core/history';
import { sessionChanges, type Changes } from '../core/history';

interface AnalyseResult {
  versions?: ReleaseVersion[];
  report?: ReadinessReport;
  notes?: ReleaseNotes;
  history?: Snapshot[];
  trend?: Trend | null;
  pace?: string;
  changes?: Changes | null;
  path?: string;
  pathSteps?: FastestPath;
  cut?: { verdictAfter: Verdict; scoreAfter: number; keys: string[]; highPriority: string[]; target?: string };
  skipLabels?: string[];
  noRelease?: boolean;
  error?: string;
}

const VERDICT: Record<Verdict, { label: string; appearance: 'success' | 'moved' | 'removed'; message: 'success' | 'warning' | 'error' }> = {
  ship: { label: 'Ship it', appearance: 'success', message: 'success' },
  almost: { label: 'Almost', appearance: 'moved', message: 'warning' },
  hold: { label: 'Hold', appearance: 'removed', message: 'error' },
};

const LEVEL: Record<CheckResult['level'], { label: string; appearance: 'success' | 'moved' | 'removed' | 'default' }> = {
  skip: { label: 'Skipped', appearance: 'default' },
  pass: { label: 'Pass', appearance: 'success' },
  warn: { label: 'Watch', appearance: 'moved' },
  fail: { label: 'Fix', appearance: 'removed' },
};

const card = xcss({
  padding: 'space.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
});

/** The issues behind a check, each a link to the issue, plus one link that lists them all in Jira search. */
function IssueLinks({ keys }: { keys: string[] }) {
  const shown = keys.slice(0, 12);
  const all = keys.length > 1 ? searchUrl(keys) : undefined;
  return (
    <Inline space="space.100" shouldWrap alignBlock="center">
      {shown.map((k) => {
        const url = issueUrl(k);
        return url ? (
          <Link key={k} href={url}>
            {k}
          </Link>
        ) : (
          <Text key={k} size="small">
            {k}
          </Text>
        );
      })}
      {keys.length > shown.length && <Text size="small">{`and ${keys.length - shown.length} more`}</Text>}
      {all && <Link href={all}>{`Open all ${keys.length} in Jira`}</Link>}
    </Inline>
  );
}

function CheckRow({ check }: { check: CheckResult }) {
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={LEVEL[check.level].appearance} isBold>
            {LEVEL[check.level].label}
          </Lozenge>
          <Text>
            <Strong>{check.title}</Strong>
          </Text>
          {check.penalty > 0 && <Lozenge>{`-${check.penalty} pts`}</Lozenge>}
        </Inline>
        <Text>{check.detail}</Text>
        {check.issueKeys.length > 0 && <IssueLinks keys={check.issueKeys} />}
      </Stack>
    </Box>
  );
}

const LABEL: Record<Verdict, string> = { ship: 'Ship it', almost: 'Almost', hold: 'Hold' };

/**
 * The ways to ship on time, in one card: the fastest fixes, then (when it would give a better
 * verdict) the work to move out. The move is read-only here; the Shipshape agent does it, after the user says yes.
 */
function PathList({ path, cut }: { path?: FastestPath; cut?: AnalyseResult['cut'] }) {
  if (!path && !cut) return null;
  const where = cut?.target ? `to ${cut.target}` : 'out of this release';
  const high = cut?.highPriority.length ? ` ${cut.highPriority.join(', ')} ${cut.highPriority.length === 1 ? 'is' : 'are'} high priority: check with the team first.` : '';
  return (
    <Box xcss={card}>
      <Stack space="space.050">
        {path && (
          <>
            <Text>
              <Strong>{`Fastest way to ${LABEL[path.target]}`}</Strong>
            </Text>
            {path.steps.map((s, i) => (
              <Text key={s.title}>{`${i + 1}. ${s.title}${s.issueKeys.length ? ` (${s.issueKeys.slice(0, 4).join(', ')}${s.issueKeys.length > 4 ? ', ...' : ''})` : ''}${s.points ? `, +${s.points} pts` : ''}`}</Text>
            ))}
            <Text size="small">{`Score after: ${path.scoreAfter}`}</Text>
          </>
        )}
        {cut && (
          <>
            <Text>
              <Strong>{path ? 'Or move work out' : 'Move work out'}</Strong>
            </Text>
            <Text>{`Moving ${cut.keys.join(', ')} ${where} would take this release to ${LABEL[cut.verdictAfter]}, ${cut.scoreAfter}/100.${high}`}</Text>
            <Text size="small">Ask the Shipshape agent in Rovo to move them. Nothing moves until you say yes.</Text>
          </>
        )}
      </Stack>
    </Box>
  );
}

/** Passed and skipped checks in one line each, so the cards are only the things to act on. */
function QuietChecks({ checks }: { checks: CheckResult[] }) {
  const passed = checks.filter((c) => c.level === 'pass').map((c) => c.title);
  const skipped = checks.filter((c) => c.level === 'skip');
  return (
    <Stack space="space.050">
      {passed.length > 0 && <Text size="small">{`Passed: ${passed.join(', ')}.`}</Text>}
      {skipped.map((c) => (
        <Text key={c.id} size="small">{`Skipped: ${c.title}. ${c.detail}`}</Text>
      ))}
    </Stack>
  );
}

/** The draft as a reader will see it: a heading per section and one bullet per issue, the key linked. */
function NotesPreview({ notes }: { notes?: ReleaseNotes }) {
  if (!notes) return null;
  if (notes.sections.length === 0) return <Text>No customer facing changes are done yet.</Text>;
  return (
    <Stack space="space.150">
      {notes.sections.map((s) => (
        <Stack key={s.title} space="space.050">
          <Heading size="xsmall">{s.title}</Heading>
          <List type="unordered">
            {s.items.map((item) => {
              const url = issueUrl(item.key);
              return (
                <ListItem key={item.key}>
                  <Inline space="space.075" shouldWrap>
                    <Text>{item.text}</Text>
                    {url ? <Link href={url}>{item.key}</Link> : <Text>{item.key}</Text>}
                  </Inline>
                </ListItem>
              );
            })}
          </List>
        </Stack>
      ))}
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const projectKey = (context?.extension as { project?: { key?: string } } | undefined)?.project?.key;
  const [versionId, setVersionId] = useState<string | undefined>();
  const [result, setResult] = useState<AnalyseResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [spaceKey, setSpaceKey] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<{ ok: boolean; text: string; url?: string } | null>(null);
  const [showMarkdown, setShowMarkdown] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [sample, setSample] = useState<{ canCreate: boolean; name?: string; issues?: number; unfinished?: boolean } | null>(null);
  const [seedCount, setSeedCount] = useState<string | null>(null);
  // Guards against a double click before the disabled state renders.
  const seedingRef = useRef(false);
  const currentVersion = useRef<string | undefined>(undefined);
  currentVersion.current = versionId;
  const [seeding, setSeeding] = useState(false);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);

  const publish = async () => {
    setPublishing(true);
    setPublished(null);
    try {
      const r = (await invoke('publishNotes', {
        spaceKey,
        versionId: result?.report?.version.id,
        markdown: result?.notes?.markdown,
      })) as {
        published?: boolean;
        title?: string;
        url?: string;
        error?: string;
      };
      setPublished(
        r.published
          ? { ok: true, text: `Published "${r.title}".`, url: r.url }
          : { ok: false, text: r.error ?? 'Could not publish.' },
      );
    } catch (e) {
      setPublished({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setPublishing(false);
    }
  };

  // Only the newest request may update the page, so a slow earlier answer
  // never overwrites the release the user just picked.
  const latest = useRef(0);
  // The page's previous check, so a re-check in the same session can say what changed.
  const lastReport = useRef<ReadinessReport | undefined>(undefined);
  const [sessionLine, setSessionLine] = useState<string | null>(null);

  // quiet: an automatic reload (after creating the sample), not a check the user asked for.
  const load = async (id?: string, quiet = false) => {
    if (!projectKey) return;
    const ticket = ++latest.current;
    setLoading(true);
    try {
      const r = (await invoke('analyse', { projectKey, versionId: id })) as AnalyseResult;
      if (ticket === latest.current) {
        const prev = lastReport.current;
        const at = prev ? new Date(prev.generatedAt) : undefined;
        const time = at ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
        if (!quiet) {
          setSessionLine(prev && r.report && !r.changes ? sessionChanges(prev, r.report, time) : null);
          if (r.report) lastReport.current = r.report;
        }
        setResult(r);
      }
    } catch (e) {
      if (ticket === latest.current) setResult({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  };

  useEffect(() => {
    setPublished(null);
    setShowMarkdown(false);
    load(versionId);
  }, [projectKey, versionId]);

  // Nothing to check (a fresh project, or a judge's test site): offer the sample release.
  const empty = Boolean(result?.noRelease);
  // Ask once per page: offered on empty projects, or when an earlier run stopped partway.
  useEffect(() => {
    if (!projectKey || sample) return;
    invoke('sampleStatus')
      .then((r) => setSample(r as { canCreate: boolean; name?: string; issues?: number; unfinished?: boolean }))
      .catch(() => setSample({ canCreate: false }));
  }, [projectKey]);
  const offerSample = Boolean(sample?.canCreate && (empty || sample?.unfinished));

  const createSample = async () => {
    if (seedingRef.current) return;
    seedingRef.current = true;
    setSeeding(true);
    setSeedMessage(null);
    try {
      type Seeded = { versionId?: string; blockedKey?: string; done?: boolean; made?: number; total?: number; warnings?: string[]; error?: string };
      const warnings = new Set<string>();
      let r: Seeded = {};
      // Each call does what fits in the resolver's time limit; keep going until the release is complete.
      for (let round = 0; round < 12; round++) {
        r = (await invoke('createSampleRelease')) as Seeded;
        if (r.error || !r.versionId) {
          setSeedMessage(`${r.error ?? 'Could not create the sample release.'} Press the button again to pick up where it stopped.`);
          setSample((s) => (s ? { ...s, unfinished: true } : s));
          return;
        }
        r.warnings?.forEach((w) => warnings.add(w));
        if (r.done) break;
        setSeedCount(`${r.made ?? 0} of ${r.total ?? 0} issues`);
      }
      if (!r.done) {
        setSeedMessage('Jira is slow right now. Press the button again to finish the sample release.');
        setSample((s) => (s ? { ...s, unfinished: true } : s));
        return;
      }
      setSample((s) => (s ? { ...s, unfinished: false } : s));
      // Point a first-time visitor (often a judge) at the two best next steps.
      const tryNext = r.blockedKey ? `Sample ready. Next: open ${r.blockedKey} and click Release readiness under the title to see why it holds the release. Then ask the Shipshape agent in Rovo "What is the fastest way to get to Ship it?"` : 'Sample ready.';
      setSeedMessage([tryNext, ...warnings].join(' '));
      // Picking the release loads it (see the effect above). Jira search can lag a moment
      // behind brand new issues, so check once more shortly after, unless the user moved on.
      const id = r.versionId!;
      setVersionId(id);
      setTimeout(() => {
        if (currentVersion.current === id) load(id, true);
      }, 3000);
    } catch (e) {
      setSeedMessage(`${e instanceof Error ? e.message : String(e)} Press the button again to pick up where it stopped.`);
      setSample((s) => (s ? { ...s, unfinished: true } : s));
    } finally {
      seedingRef.current = false;
      setSeeding(false);
      setSeedCount(null);
    }
  };

  if (!projectKey || (loading && !result)) return <Spinner label="Reading your release" />;

  const report = result?.report;
  const options = (result?.versions ?? []).map((v) => ({
    label: `${v.name}${v.released ? ' (released)' : ''}${v.releaseDate ? `, ${v.releaseDate}` : ''}`,
    value: v.id,
  }));

  return (
    <Stack space="space.300">
      <Inline space="space.200" alignBlock="end" spread="space-between">
        <Box xcss={xcss({ width: '320px' })}>
          <Select
            id="release"
            options={options}
            value={options.find((o) => o.value === (versionId ?? report?.version.id))}
            onChange={(o: { value: string } | null) => o && setVersionId(o.value)}
            placeholder="Pick a release"
          />
        </Box>
        {!empty && (
          <Button onClick={() => load(versionId)} isDisabled={loading}>
            {loading ? 'Checking' : 'Check again'}
          </Button>
        )}
      </Inline>

      {result?.error && (
        <SectionMessage appearance={empty ? 'information' : 'warning'} title={empty ? 'Nothing to check yet' : 'Shipshape could not read this release'}>
          {!empty && <Text>{result.error}</Text>}
          {empty && <Text>Add issues to a release (Fix versions) and Shipshape scores it here.</Text>}
          {empty && sample && !sample.canCreate && <Text>A project admin can open this page and click Create a sample release.</Text>}
        </SectionMessage>
      )}

      {offerSample && sample && (
        <Box xcss={card}>
          <Stack space="space.100">
            <Heading size="small">{sample.unfinished ? 'Finish the sample release' : 'Try it with a sample release'}</Heading>
            <Text>{`Creates the release "${sample.name}" with ${sample.issues} realistic issues in this project, including a blocker, an unassigned task and a story with no acceptance criteria, so you can see every check. Nothing is deleted.`}</Text>
            <Inline>
              <Button appearance="primary" onClick={createSample} isDisabled={seeding}>
                {seeding ? `Creating issues${seedCount ? ` (${seedCount})` : ''}` : sample.unfinished ? 'Finish the sample release' : 'Create a sample release'}
              </Button>
            </Inline>
          </Stack>
        </Box>
      )}
      {seedMessage && <SectionMessage appearance="information"><Text>{seedMessage}</Text></SectionMessage>}

      {report && (
        <>
          <SectionMessage appearance={VERDICT[report.verdict].message} title={`${report.version.name}: ${VERDICT[report.verdict].label}, ${report.score}/100`}>
            <Text>{report.headline}</Text>
            {/* Real trends only here; sample days are explained on the History tab. */}
            {result?.changes ? <Text>{result.changes.summary}</Text> : sessionLine ? <Text>{sessionLine}</Text> : result?.trend && !result.trend.fromSample && <Text>{result.trend.summary}</Text>}
          </SectionMessage>
          <PathList path={result?.pathSteps} cut={result?.cut} />
          <Stack space="space.100">
            <Text>{`${report.totals.done} of ${report.totals.issues} issues done, ${report.totals.inProgress} in progress, ${report.totals.todo} to do`}</Text>
            <ProgressBar ariaLabel="Share of release done" value={report.totals.issues ? report.totals.done / report.totals.issues : 0} />
          </Stack>
          <Tabs id="shipshape-tabs">
            <TabList>
              <Tab>Checks</Tab>
              <Tab>Release notes</Tab>
              <Tab>History</Tab>
            </TabList>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                <Stack space="space.150">
                  {report.checks
                    .filter((c) => c.level === 'fail' || c.level === 'warn')
                    .map((c) => (
                      <CheckRow key={c.id} check={c} />
                    ))}
                  <QuietChecks checks={report.checks} />
                  <Inline>
                    <Button appearance="subtle" onClick={() => setShowRules((v) => !v)}>
                      {showRules ? 'Hide how the score works' : 'How the score works'}
                    </Button>
                  </Inline>
                  {showRules && (
                    <Stack space="space.050">
                      {scoreRules().map((line) => (
                        <Text key={line} size="small">{line}</Text>
                      ))}
                    </Stack>
                  )}
                </Stack>
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                <Stack space="space.150">
                  <Heading size="small">{result?.notes?.title}</Heading>
                  <Text>{`Draft from done issues. Issues labelled ${(result?.skipLabels ?? ['internal', 'chore', 'tech-debt', 'no-release-notes']).join(', ') || '(none set)'} are left out. Ask the Shipshape agent in Rovo to rewrite it for customers.`}</Text>
                  <NotesPreview notes={result?.notes} />
                  <Inline>
                    <Button appearance="subtle" onClick={() => setShowMarkdown((v) => !v)}>
                      {showMarkdown ? 'Hide text' : 'Copy as text'}
                    </Button>
                  </Inline>
                  {showMarkdown && <CodeBlock language="markdown" text={result?.notes?.markdown ?? ''} />}
                  <Inline space="space.100" alignBlock="center">
                    <Box xcss={xcss({ width: '160px' })}>
                      <Textfield
                        id="space-key"
                        placeholder="Space key, e.g. ENG"
                        value={spaceKey}
                        onChange={(e) => {
                          setSpaceKey(String(e.target.value ?? ''));
                          setPublished(null);
                        }}
                      />
                    </Box>
                    <Button onClick={publish} isDisabled={publishing || loading || !spaceKey.trim()}>
                      {publishing ? 'Publishing' : 'Publish to Confluence'}
                    </Button>
                  </Inline>
                  {published && (
                    <SectionMessage appearance={published.ok ? 'success' : 'error'}>
                      <Text>{published.text}</Text>
                      {published.url && <Link href={published.url}>Open the page in Confluence</Link>}
                    </SectionMessage>
                  )}
                </Stack>
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                <Stack space="space.100">
                {(result?.history?.length ?? 0) < 2 ? (
                  <Text>Shipshape saves one snapshot per day each time this release is checked. Come back tomorrow to see the trend.</Text>
                ) : (
                  <LineChart
                    title="Readiness score"
                    subtitle={result?.trend?.summary}
                    data={(result?.history ?? []).map((h) => ({ date: h.date, score: h.score, series: 'Score' }))}
                    xAccessor="date"
                    yAccessor="score"
                    colorAccessor="series"
                  />
                )}
                {result?.pace && <Text>{result.pace}</Text>}
                {result?.history?.some((h) => h.auto) && (
                  <Text size="small">Days nobody opened Shipshape were recorded by the daily check, which cannot see pull requests, so it skips the Code merged check.</Text>
                )}
                {result?.history?.some((h) => h.sample) && (
                  <Text size="small">{`Sample data before ${result.history.find((h) => !h.sample)?.date ?? 'today'}: added with the sample release so the chart has a shape. Real checks are saved once a day from then on.`}</Text>
                )}
                </Stack>
              </Box>
            </TabPanel>
          </Tabs>
        </>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
