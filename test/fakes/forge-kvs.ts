const store = new Map<string, unknown>();
(globalThis as unknown as { __kvs: Map<string, unknown> }).__kvs = store;
export const kvs = {
  get: async (k: string) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
  set: async (k: string, v: unknown) => void store.set(k, structuredClone(v)),
  delete: async (k: string) => void store.delete(k),
};
export default kvs;
