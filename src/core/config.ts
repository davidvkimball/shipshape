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
    skipLabels: [...new Set(labels.map((l) => String(l).trim().toLowerCase()).filter((l) => /^[a-z0-9_.-]{1,64}$/.test(l)))].slice(0, 30),
    requireAcceptanceCriteria: typeof r.requireAcceptanceCriteria === 'boolean' ? r.requireAcceptanceCriteria : DEFAULT_CONFIG.requireAcceptanceCriteria,
  };
}
