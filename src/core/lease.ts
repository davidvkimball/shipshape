// A short lease so two admins pressing "Create a sample release" at the same time don't
// both seed the project. Forge's key-value store has no conditional set for plain keys
// (transaction conditions are for custom entities only), so this writes a random token and
// reads it back: the window for a tie is a few milliseconds instead of a whole run. The
// lease outlives one resolver call (about 25 s at most) and then expires on its own, so a
// crashed run never blocks the button for long.

export interface LeaseStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

interface Lease {
  token: string;
  until: number;
}

const isLease = (v: unknown): v is Lease => Boolean(v) && typeof (v as Lease).token === 'string' && typeof (v as Lease).until === 'number';

export const LEASE_MS = 30_000;

/** Returns a release function when the lease is ours, or undefined when someone else holds it. */
export async function acquireLease(store: LeaseStore, key: string, now = Date.now(), token = randomToken()): Promise<(() => Promise<void>) | undefined> {
  const held = await store.get(key);
  if (isLease(held) && held.until > now && held.token !== token) return undefined;
  await store.set(key, { token, until: now + LEASE_MS });
  const check = await store.get(key);
  if (!isLease(check) || check.token !== token) return undefined;
  return async () => {
    const still = await store.get(key);
    if (isLease(still) && still.token === token) await store.delete(key);
  };
}

function randomToken(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}
