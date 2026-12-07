import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { normalizeConfig, type ShipshapeConfig } from './core/config';

const keyFor = (projectKey: string) => `config:${projectKey}`;

export async function getConfig(projectKey: string): Promise<ShipshapeConfig> {
  try {
    return normalizeConfig(await kvs.get(keyFor(projectKey)));
  } catch (e) {
    console.warn(`Could not read config for ${projectKey}`, e);
    return normalizeConfig(null);
  }
}

/** Only project admins may change settings. Checked as the calling user. */
export async function canAdminister(projectKey: string): Promise<boolean> {
  // Jira admins (ADMINISTER) can manage any project's releases even when the project's
  // permission scheme does not list them, which is common on a fresh test site.
  const res = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS,ADMINISTER`,
    { headers: { Accept: 'application/json' } },
  );
  if (!res.ok) return false;
  const body = (await res.json()) as {
    permissions?: { ADMINISTER_PROJECTS?: { havePermission?: boolean }; ADMINISTER?: { havePermission?: boolean } };
  };
  return body.permissions?.ADMINISTER_PROJECTS?.havePermission === true || body.permissions?.ADMINISTER?.havePermission === true;
}

export async function saveConfig(projectKey: string, raw: unknown): Promise<ShipshapeConfig> {
  // Merge over what is saved, so a partial update keeps the other settings.
  const current = await getConfig(projectKey);
  const config = normalizeConfig({ ...current, ...((raw && typeof raw === 'object' ? raw : {}) as object) });
  await kvs.set(keyFor(projectKey), config);
  return config;
}
