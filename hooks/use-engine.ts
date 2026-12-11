import { useEffect, useState, useSyncExternalStore } from "react";

type Engine<S> = {
  subscribe: (fn: () => void) => () => void;
  getSnapshot: () => S;
  start: () => unknown;
  destroy: () => void;
};

const noopSub = () => () => {};

/** Create a browser-only engine once per mount and subscribe to its snapshots. */
export function useEngine<S, E extends Engine<S>>(factory: () => E): [E | null, S | null] {
  const [engine, setEngine] = useState<E | null>(null);
  useEffect(() => {
    const e = factory();
    setEngine(e);
    void e.start();
    return () => e.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const snap = useSyncExternalStore(
    engine?.subscribe ?? noopSub,
    () => (engine ? engine.getSnapshot() : null),
    () => null,
  );
  return [engine, snap];
}
