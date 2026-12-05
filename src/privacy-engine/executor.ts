// Runs a local computation only after the Decision Engine has agreed that it is local.
import type { Decision } from './decision.ts';

export function runLocal<T>(decision: Decision, compute: () => T): { decision: Decision; value: T } {
  if (decision.target !== 'local') throw new Error(`Refused to run ${decision.operationId} locally: ${decision.reason}`);
  return { decision, value: compute() };
}
