import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acquireLease, LEASE_MS } from '../src/core/lease.ts';

const memoryStore = () => {
  const m = new Map<string, unknown>();
  return { m, get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k) };
};

test('a second admin cannot seed while the first holds the lease', async () => {
  const s = memoryStore();
  const first = await acquireLease(s, 'lease', 1000, 'a');
  assert.ok(first);
  assert.equal(await acquireLease(s, 'lease', 2000, 'b'), undefined);
  await first!();
  assert.equal(s.m.has('lease'), false);
  assert.ok(await acquireLease(s, 'lease', 3000, 'b'));
});

test('an expired lease (a crashed run) does not block the button', async () => {
  const s = memoryStore();
  await acquireLease(s, 'lease', 1000, 'a');
  assert.ok(await acquireLease(s, 'lease', 1000 + LEASE_MS + 1, 'b'));
});

test('releasing never removes someone else\'s lease, and a lost tie backs off', async () => {
  const s = memoryStore();
  const a = await acquireLease(s, 'lease', 1000, 'a');
  // a's lease expired and b took over before a finished.
  const b = await acquireLease(s, 'lease', 1000 + LEASE_MS + 1, 'b');
  await a!();
  assert.equal((s.m.get('lease') as { token: string }).token, 'b');
  await b!();
  // Two writers at once: the one whose token is not read back loses.
  const racy = { ...memoryStore(), set: async () => undefined, get: async () => ({ token: 'other', until: 0 }) };
  assert.equal(await acquireLease(racy, 'lease', 5000, 'c'), undefined);
});
