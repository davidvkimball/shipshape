import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  HelperMessage,
  Label,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  Toggle,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ShipshapeConfig } from '../core/config';

interface SettingsResult {
  projectKey?: string;
  config?: ShipshapeConfig;
  canEdit?: boolean;
  saved?: boolean;
  error?: string;
}

function Settings() {
  const [loaded, setLoaded] = useState<SettingsResult | null>(null);
  const [staleDays, setStaleDays] = useState('14');
  const [skipLabels, setSkipLabels] = useState('');
  const [requireAc, setRequireAc] = useState(true);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = (r: SettingsResult) => {
    if (r.config) {
      setStaleDays(String(r.config.staleDays));
      setSkipLabels(r.config.skipLabels.join(', '));
      setRequireAc(r.config.requireAcceptanceCriteria);
    }
  };

  useEffect(() => {
    invoke('getSettings')
      .then((r) => {
        setLoaded(r as SettingsResult);
        apply(r as SettingsResult);
      })
      .catch((e) => setLoaded({ error: e instanceof Error ? e.message : String(e) }));
  }, []);

  const save = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const r = (await invoke('saveSettings', {
        config: { staleDays, skipLabels, requireAcceptanceCriteria: requireAc },
      })) as SettingsResult;
      if (r.error) setStatus({ ok: false, text: r.error });
      else {
        apply(r);
        setStatus({ ok: true, text: 'Saved. The next readiness check uses these rules.' });
      }
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return <Spinner label="Loading settings" />;
  if (loaded.error) return <SectionMessage appearance="warning"><Text>{loaded.error}</Text></SectionMessage>;
  const locked = !loaded.canEdit;

  return (
    <Box xcss={xcss({ maxWidth: '560px' })}>
      <Stack space="space.300">
        <Heading size="medium">{`Shipshape rules for ${loaded.projectKey}`}</Heading>
        {locked && (
          <SectionMessage appearance="information">
            <Text>Only project admins can change these rules.</Text>
          </SectionMessage>
        )}
        <Stack space="space.050">
          <Label labelFor="staleDays">Stale after (days)</Label>
          <Textfield id="staleDays" type="number" value={staleDays} isDisabled={locked} onChange={(e) => setStaleDays(String(e.target.value ?? ''))} />
          <HelperMessage>Open issues that have not moved for this many days count as stale. 1 to 365.</HelperMessage>
        </Stack>
        <Stack space="space.050">
          <Label labelFor="skipLabels">Leave out of release notes</Label>
          <Textfield id="skipLabels" value={skipLabels} isDisabled={locked} onChange={(e) => setSkipLabels(String(e.target.value ?? ''))} />
          <HelperMessage>Comma separated Jira labels, for example internal, chore, tech-debt.</HelperMessage>
        </Stack>
        <Stack space="space.050">
          <Label labelFor="requireAc">Check acceptance criteria on stories</Label>
          <Toggle id="requireAc" isChecked={requireAc} isDisabled={locked} onChange={() => setRequireAc(!requireAc)} />
          <HelperMessage>Turn off if your team keeps acceptance criteria somewhere other than the description.</HelperMessage>
        </Stack>
        {status && (
          <SectionMessage appearance={status.ok ? 'success' : 'error'}>
            <Text>{status.text}</Text>
          </SectionMessage>
        )}
        <Box>
          <Button appearance="primary" onClick={save} isDisabled={locked || saving}>
            {saving ? 'Saving' : 'Save rules'}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Settings />
  </React.StrictMode>,
);
