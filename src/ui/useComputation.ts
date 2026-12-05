import { useEffect, useMemo } from 'react';
import type { Operation } from '../privacy-engine/index.ts';
import { execute, record } from '../app/store.ts';

/** A computation shown on screen: decided by the engine, then logged each time its inputs change. */
export function useComputation<T>(op: Operation, compute: () => T, deps: unknown[], what: string, enabled = true): T {
  const result = useMemo(() => execute(op, compute), deps);
  useEffect(() => { if (enabled) void record(result.decision, what); }, [result]);
  return result.value;
}
