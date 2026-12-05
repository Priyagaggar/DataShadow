// Reusable data-minimisation primitives. None of these makes data anonymous on its own.

/** Generalise a number to the nearest step. A non-zero value never rounds to zero. */
export function coarsen(value: number, step: number): number {
  if (!value) return 0;
  const r = Math.round(value / step) * step;
  return r === 0 ? Math.sign(value) * step : r;
}

/** Replaces identifying labels with stable per-request aliases. The mapping never leaves the device. */
export class Pseudonymizer {
  private map = new Map<string, string>();
  private prefix: string;
  constructor(prefix: string) { this.prefix = prefix; }
  alias(real: string): string {
    let a = this.map.get(real);
    if (!a) { a = `${this.prefix}-${this.map.size + 1}`; this.map.set(real, a); }
    return a;
  }
  mapping(): Record<string, string> {
    return Object.fromEntries([...this.map].map(([real, alias]) => [alias, real]));
  }
}

/** Uniform in (0,1) from the platform CSPRNG. */
function uniform(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return (a[0] + 0.5) / 2 ** 32;
}

/**
 * Local differential privacy with the Laplace mechanism. Each value is clipped to [0, clip];
 * epsilon is split across the k values so the whole report is epsilon-DP.
 * (Floating-point Laplace has known edge weaknesses; adequate for a demonstration, not for an audit.)
 */
export function laplaceReport(values: number[], clip: number, epsilon: number, rand = uniform): number[] {
  if (epsilon <= 0 || clip <= 0) throw new Error('epsilon and clip must be positive');
  const scale = (clip * values.length) / epsilon;
  return values.map(v => {
    const u = rand() - 0.5;
    const noise = -scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
    return Math.round(Math.min(clip, Math.max(0, v)) + noise);
  });
}
