import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Inline, Lozenge, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { IssueRole } from '../core/readiness';
import type { Verdict } from '../core/types';

interface IssueResult {
  release?: string;
  score?: number;
  verdict?: Verdict;
  headline?: string;
  role?: IssueRole;
  noRelease?: boolean;
  error?: string;
}

const VERDICT: Record<Verdict, { label: string; appearance: 'success' | 'moved' | 'removed' }> = {
  ship: { label: 'Ship it', appearance: 'success' },
  almost: { label: 'Almost', appearance: 'moved' },
  hold: { label: 'Hold', appearance: 'removed' },
};

function IssuePanel() {
  const [result, setResult] = useState<IssueResult | null>(null);

  useEffect(() => {
    invoke('issueRole')
      .then((r) => setResult(r as IssueResult))
      .catch((e) => setResult({ error: e instanceof Error ? e.message : String(e) }));
  }, []);

  if (!result) return <Spinner label="Checking the release" />;
  if (result.error) return <SectionMessage appearance="warning"><Text>{result.error}</Text></SectionMessage>;
  if (result.noRelease || !result.verdict || !result.role) {
    return <Text>This issue is not in a release yet. Set a fix version to see how it affects readiness.</Text>;
  }

  const holding = result.role.problems.length > 0;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={VERDICT[result.verdict].appearance} isBold>
          {VERDICT[result.verdict].label}
        </Lozenge>
        <Text>
          <Strong>{`${result.release}: ${result.score}/100`}</Strong>
        </Text>
      </Inline>
      <SectionMessage appearance={holding ? 'warning' : 'success'}>
        <Text>{result.role.summary}</Text>
      </SectionMessage>
      {holding && (
        <Inline space="space.075" shouldWrap>
          {result.role.problems.map((p) => (
            <Lozenge key={p.id} appearance={p.level === 'fail' ? 'removed' : 'moved'}>
              {p.title}
            </Lozenge>
          ))}
        </Inline>
      )}
      <Text size="small">{result.headline}</Text>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanel />
  </React.StrictMode>,
);
