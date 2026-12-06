// Per-project settings a team can change on the Shipshape settings page.

export interface ShipshapeConfig {
  staleDays: number;
  skipLabels: string[];
  requireAcceptanceCriteria: boolean;
}

export const DEFAULT_CONFIG: ShipshapeConfig = {
  staleDays: 14,
  skipLabels: ['internal', 'no-release-notes', 'tech-debt', 'chore'],
  requireAcceptanceCriteria: true,
};

/** Jira labels cannot contain spaces; keep anything else up to 255 characters. */
export function isValidLabel(l: string): boolean {
  return /^[^\s,]{1,255}$/u.test(l);
}

/** Problems with form input, in words a person can act on. Empty when the input is fine. */
export function validateConfigInput(raw: unknown): string[] {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  if (r.staleDays !== undefined) {
    const n = Number(r.staleDays);
    if (String(r.staleDays).trim() === '' || !Number.isInteger(n) || n < 1 || n > 365) problems.push('Stale after must be a whole number of days from 1 to 365.');
  }
  if (typeof r.skipLabels === 'string') {
    const bad = r.skipLabels.split(',').map((l) => l.trim()).filter((l) => l && !isValidLabel(l));
    if (bad.length) problems.push(`These are not valid Jira labels: ${bad.join(', ')}.`);
  }
  return problems;
}

/** Accept anything (stored data, form input) and return a safe config. */
export function normalizeConfig(raw: unknown): ShipshapeConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const days = Number(r.staleDays);
  const labels = Array.isArray(r.skipLabels)
    ? r.skipLabels
    : typeof r.skipLabels === 'string'
      ? r.skipLabels.split(',')
      : DEFAULT_CONFIG.skipLabels;
  return {
    staleDays: Number.isFinite(days) && days >= 1 ? Math.min(365, Math.round(days)) : DEFAULT_CONFIG.staleDays,
    skipLabels: [...new Set(labels.map((l) => String(l).trim().toLowerCase()).filter(isValidLabel))].slice(0, 30),
    requireAcceptanceCriteria: typeof r.requireAcceptanceCriteria === 'boolean' ? r.requireAcceptanceCriteria : DEFAULT_CONFIG.requireAcceptanceCriteria,
  };
}
