// The only door to the network. Nothing is sent without the Decision Engine's verdict, and every
// request is recorded exactly as sent, before it is sent.
import type { Decision } from './decision.ts';

export interface TransmissionEvent {
  id: string;
  at: number;
  purpose: string;
  method: string;
  path: string;
  /** Exact request body string, or null when there is no body. Secrets are replaced and listed in `withheld`. */
  body: string | null;
  withheld: string[];
  bytes: number;
  dataCategory: string;
  transformation: string;
  reason: string;
  consent: string;
  status: number | 'pending' | 'network-error' | 'timeout';
  response: string | null;
}

export interface Meta { purpose: string; dataCategory: string; transformation: string; reason: string; consent: string; timeoutMs?: number;
  decision: Decision;
  /** The user approved this particular request. */
  approved?: boolean }

export class NotPermittedError extends Error { name = 'NotPermittedError'; }

/** The request failed or was too slow. The server may or may not have received it. */
export class NetworkError extends TypeError { name = 'NetworkError'; }

export const DEFAULT_TIMEOUT_MS = 15_000;

export type Recorder = (e: TransmissionEvent) => void | Promise<void>;

const SECRET_FIELDS = ['password', 'token'];
const redact = (text: string, withheld: string[]) => {
  try {
    return JSON.stringify(JSON.parse(text), (k, v) => {
      if (SECRET_FIELDS.includes(k)) { withheld.push(k); return '[withheld from log]'; }
      return v;
    });
  } catch { return text; }
};

export class Gateway {
  private record: Recorder;
  private fetchImpl: typeof fetch;
  private base: string;
  constructor(record: Recorder, fetchImpl: typeof fetch = (...a) => fetch(...a), base = '') {
    this.record = record; this.fetchImpl = fetchImpl; this.base = base;
  }

  async send<R>(method: string, path: string, meta: Meta, body?: unknown, token?: string): Promise<{ status: number; data: R }> {
    const { decision, approved, timeoutMs = DEFAULT_TIMEOUT_MS, ...details } = meta;
    if (decision.target !== 'remote') throw new NotPermittedError(`Refused to send: ${decision.reason}`);
    if (decision.needsApproval && !approved) throw new NotPermittedError('Refused to send: this needs your approval.');
    const raw = body === undefined ? null : JSON.stringify(body);
    const withheld: string[] = [];
    const event: TransmissionEvent = {
      ...details, id: crypto.randomUUID(), at: Date.now(), method, path,
      body: raw === null ? null : redact(raw, withheld), withheld,
      bytes: raw === null ? 0 : new TextEncoder().encode(raw).length,
      status: 'pending', response: null,
    };
    await this.record(event);
    const headers: Record<string, string> = {};
    if (raw !== null) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let res: Response, text: string;
    try {
      res = await this.fetchImpl(this.base + path, { method, headers, body: raw ?? undefined, signal: abort.signal });
      text = await res.text(); // a stalled body counts as slow too
    } catch {
      const status = abort.signal.aborted ? 'timeout' : 'network-error';
      await this.record({ ...event, status });
      throw new NetworkError(status === 'timeout' ? `No response within ${timeoutMs / 1000}s` : 'Network unreachable');
    } finally { clearTimeout(timer); }
    await this.record({ ...event, status: res.status, response: redact(text, []) });
    let data: unknown = null;
    try { data = JSON.parse(text); } catch { /* non-JSON error page */ }
    return { status: res.status, data: data as R };
  }
}
