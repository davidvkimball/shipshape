type Fn = (req: { payload: unknown; context: unknown }) => unknown;
export default class Resolver {
  private fns: Record<string, Fn> = {};
  define(name: string, fn: Fn) {
    this.fns[name] = fn;
  }
  getDefinitions() {
    const fns = this.fns;
    return (event: { call: { functionKey: string; payload?: unknown }; context: unknown }) =>
      fns[event.call.functionKey]({ payload: event.call.payload ?? {}, context: event.context });
  }
}
