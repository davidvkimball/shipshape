import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  CodeBlock,
  Heading,
  Inline,
  LineChart,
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
import type { CheckResult, ReadinessReport, ReleaseVersion, Verdict } from '../core/types';
import type { ReleaseNotes } from '../core/notes';
import type { Snapshot, Trend } from '../core/history';

interface AnalyseResult {
  versions?: ReleaseVersion[];
  report?: ReadinessReport;
  notes?: ReleaseNotes;
  history?: Snapshot[];
  trend?: Trend | null;
  skipLabels?: string[];
  error?: string;
}

const VERDICT: Record<Verdict, { label: string; appearance: 'success' | 'moved' | 'removed'; message: 'success' | 'warning' | 'error' }> = {
  ship: { label: 'Ship it', appearance: 'success', message: 'success' },
  almost: { label: 'Almost', appearance: 'moved', message: 'warning' },
  hold: { label: 'Hold', appearance: 'removed', message: 'error' },
};

const LEVEL: Record<CheckResult['level'], { label: string; appearance: 'success' | 'moved' | 'removed' }> = {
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
        </Inline>
        <Text>{check.detail}</Text>
        {check.issueKeys.length > 0 && <Text size="small">{`${check.issueKeys.slice(0, 12).join(', ')}${check.issueKeys.length > 12 ? ` and ${check.issueKeys.length - 12} more` : ''}`}</Text>}
      </Stack>
    </Box>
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
  const [published, setPublished] = useState<{ ok: boolean; text: string } | null>(null);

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
          ? { ok: true, text: `Published "${r.title}"${r.url ? ` at ${r.url}` : ''}.` }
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

  const load = async (id?: string) => {
    if (!projectKey) return;
    const ticket = ++latest.current;
    setLoading(true);
    try {
      const r = (await invoke('analyse', { projectKey, versionId: id })) as AnalyseResult;
      if (ticket === latest.current) setResult(r);
    } catch (e) {
      if (ticket === latest.current) setResult({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  };

  useEffect(() => {
    setPublished(null);
    load(versionId);
  }, [projectKey, versionId]);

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
        <Button onClick={() => load(versionId)} isDisabled={loading}>
          {loading ? 'Checking' : 'Check again'}
        </Button>
      </Inline>

      {result?.error && <SectionMessage appearance="warning" title="Nothing to check yet"><Text>{result.error}</Text></SectionMessage>}

      {report && (
        <>
          <SectionMessage appearance={VERDICT[report.verdict].message} title={`${report.version.name}: ${VERDICT[report.verdict].label}, ${report.score}/100`}>
            <Text>{report.headline}</Text>
            {result?.trend && <Text>{result.trend.summary}</Text>}
          </SectionMessage>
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
                  {report.checks.map((c) => (
                    <CheckRow key={c.id} check={c} />
                  ))}
                </Stack>
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                <Stack space="space.150">
                  <Heading size="small">{result?.notes?.title}</Heading>
                  <Text>{`Draft from done issues. Issues labelled ${(result?.skipLabels ?? ['internal', 'chore', 'tech-debt', 'no-release-notes']).join(', ') || '(none set)'} are left out. Ask the Shipshape agent in Rovo to rewrite it for customers.`}</Text>
                  <CodeBlock language="markdown" text={result?.notes?.markdown ?? ''} />
                  <Inline space="space.100" alignBlock="center">
                    <Box xcss={xcss({ width: '160px' })}>
                      <Textfield
                        id="space-key"
                        placeholder="Space key"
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
                    </SectionMessage>
                  )}
                </Stack>
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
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
