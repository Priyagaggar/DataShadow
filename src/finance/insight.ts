// The wire contract: the insight packet that may leave the device, the response that may come back,
// strict validators for both (shared with the server), and local reconstruction.
import { coarsen, Pseudonymizer, Level } from '../privacy-engine/index.ts';
import { BUILTIN_CATEGORIES, isSensitiveCategory, type Category, type Transaction } from './model.ts';
import { byCategory, live, monthOf, months, recurring, totals, type Cadence } from './analytics.ts';

export const TASKS = ['savings', 'budget', 'habits', 'unusual-growth'] as const;
export type Task = (typeof TASKS)[number];
export const TASK_LABELS: Record<Task, string> = {
  savings: 'Where can I save money?',
  budget: 'Suggest a realistic monthly budget',
  habits: 'Which recurring habits should I reconsider?',
  'unusual-growth': 'Why are my expenses increasing?',
};

const CADENCE_NAMES = ['daily', 'weekly', 'fortnightly', 'monthly'] as const;
const SHAREABLE_LABELS = new Set(BUILTIN_CATEGORIES.map(c => c.id));

export interface PacketItem {
  ref: string;
  category: string;            // built-in id, or "custom-N"
  monthlyAverage: number;
  changePct: number | null;    // latest month vs earlier average, rounded to 10
  cadence: Cadence | null;
  perMonth: number | null;
}

export interface InsightPacket {
  version: 1;
  requestId: string;           // random per request
  task: Task;
  currency: 'INR';
  monthsCovered: number;
  monthlyIncome: number | null;
  monthlyExpense: number;
  items: PacketItem[];
}

export interface ShareSettings {
  roundTo: number;
  includeIncome: boolean;
  /** Sensitive category ids the user allows into a packet. Medical is never on by default. */
  shareSensitive: string[];
}
export const DEFAULT_SHARE: ShareSettings = { roundTo: 100, includeIncome: false, shareSensitive: ['tobacco', 'alcohol'] };

export interface Built {
  packet: InsightPacket;
  /** Stays on the device. */
  refs: Record<string, { category: string; transactionIds: string[] }>;
  excluded: string[];
  /** Sensitive categories the user's settings kept out. */
  withheldCategories: string[];
}

export function buildPacket(txs: Transaction[], categories: Category[], task: Task, share: ShareSettings, blocked: string[] = []): Built {
  const all = live(txs);
  const ms = months(all).slice(-6);
  const used = all.filter(t => ms.includes(monthOf(t.date)));
  const span = Math.max(1, ms.length);
  const latest = ms.at(-1);
  const patterns = recurring(used);
  const alias = new Pseudonymizer('custom');
  const items: PacketItem[] = [];
  const refs: Built['refs'] = {};
  const withheld: string[] = [];

  const entries = Object.entries(byCategory(used)).sort((a, b) => b[1] - a[1]);
  for (const [id, total] of entries) {
    const cat = categories.find(c => c.id === id);
    const forbidden = blocked.includes(`category:${id}`)
      || (cat && (isSensitiveCategory(cat) || cat.sensitivity >= Level.HIGHLY_SENSITIVE) && !share.shareSensitive.includes(id));
    if (forbidden) { withheld.push(cat?.name ?? id); continue; }
    const pattern = patterns.find(p => p.category === id);
    const earlier = ms.slice(0, -1);
    const before = earlier.reduce((s, m) => s + (byCategory(used, m)[id] ?? 0), 0) / (earlier.length || 1);
    const now = latest ? byCategory(used, latest)[id] ?? 0 : 0;
    const ref = `p${items.length + 1}`;
    items.push({
      ref,
      category: SHAREABLE_LABELS.has(id) ? id : alias.alias(id),
      monthlyAverage: coarsen(total / span, share.roundTo),
      changePct: earlier.length && before ? Math.max(-100, Math.min(500, Math.round(((now - before) / before) * 10) * 10)) : null,
      cadence: pattern?.cadence ?? null,
      perMonth: pattern?.perMonth ?? null,
    });
    refs[ref] = { category: id, transactionIds: used.filter(t => t.type === 'expense' && t.category === id).map(t => t.id) };
    if (items.length === 12) break;
  }

  const t = totals(used);
  // Totals are computed from shared items only, so withheld categories cannot be inferred by subtraction.
  const monthlyExpense = items.reduce((s, i) => s + i.monthlyAverage, 0);
  const packet: InsightPacket = {
    version: 1, requestId: crypto.randomUUID(), task, currency: 'INR', monthsCovered: span,
    monthlyIncome: share.includeIncome && t.income ? coarsen(t.income / span, 1000) : null,
    monthlyExpense, items,
  };
  const excluded = [
    `${used.length} individual transaction records`, 'Merchant names and descriptions', 'Exact purchase dates', 'Exact amounts', 'Custom category names',
    ...(share.includeIncome ? [] : ['Income']),
    ...withheld.map(n => `Everything about ${n}`),
  ];
  return { packet, refs, excluded, withheldCategories: withheld };
}

const isNum = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).length === keys.length && keys.every(k => k in o);

/** Allow-list validation: unknown fields are rejected, and no field accepts free text. */
export function validatePacket(p: unknown): p is InsightPacket {
  if (!isObj(p) || !onlyKeys(p, ['version', 'requestId', 'task', 'currency', 'monthsCovered', 'monthlyIncome', 'monthlyExpense', 'items'])) return false;
  if (p.version !== 1 || p.currency !== 'INR' || !TASKS.includes(p.task as Task)) return false;
  if (typeof p.requestId !== 'string' || !/^[0-9a-f-]{36}$/.test(p.requestId)) return false;
  if (!isNum(p.monthsCovered, 1, 12) || !isNum(p.monthlyExpense, 0, 1e10)) return false;
  if (p.monthlyIncome !== null && !isNum(p.monthlyIncome, 0, 1e10)) return false;
  if (!Array.isArray(p.items) || p.items.length < 1 || p.items.length > 12) return false;
  return p.items.every((i, n) => isObj(i)
    && onlyKeys(i, ['ref', 'category', 'monthlyAverage', 'changePct', 'cadence', 'perMonth'])
    && i.ref === `p${n + 1}`
    && typeof i.category === 'string' && (SHAREABLE_LABELS.has(i.category) || /^custom-\d{1,2}$/.test(i.category))
    && isNum(i.monthlyAverage, 0, 1e10)
    && (i.changePct === null || isNum(i.changePct, -100, 500))
    && (i.cadence === null || CADENCE_NAMES.includes(i.cadence as Cadence))
    && (i.perMonth === null || isNum(i.perMonth, 1, 31)));
}

export interface Recommendation { ref: string; title: string; detail: string; monthlySaving: number; priority: 'high' | 'medium' | 'low' }
export interface Advice { summary: string; recommendations: Recommendation[] }

/** The client trusts nothing: refs must exist and a saving can never exceed what is spent. */
export function validateAdvice(a: unknown, packet: InsightPacket): Advice {
  if (!isObj(a) || typeof a.summary !== 'string' || !Array.isArray(a.recommendations)) throw new Error('Malformed server response');
  const recommendations = a.recommendations.flatMap((r): Recommendation[] => {
    if (!isObj(r) || typeof r.title !== 'string' || typeof r.detail !== 'string') return [];
    const item = packet.items.find(i => i.ref === r.ref);
    if (r.ref !== 'overall' && !item) return [];
    if (!isNum(r.monthlySaving, 0, item ? item.monthlyAverage : packet.monthlyExpense)) return [];
    const priority = r.priority === 'high' || r.priority === 'low' ? r.priority : 'medium';
    return [{ ref: r.ref as string, title: r.title.slice(0, 120), detail: r.detail.slice(0, 600), monthlySaving: r.monthlySaving as number, priority }];
  }).slice(0, 8);
  return { summary: a.summary.slice(0, 800), recommendations };
}

/** Share of each flexible category that the rules assume could be cut. */
export const SAVING_RATES: Record<string, number> = { tobacco: 0.5, alcohol: 0.4, dining: 0.25, entertainment: 0.25, shopping: 0.2, transport: 0.1, groceries: 0.05, other: 0.1 };

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/** Deterministic advice used offline, after a denial, and by the server when no model is configured. */
export function rulesAdvice(p: InsightPacket): Advice {
  const recs = p.items.map(i => {
    const rate = SAVING_RATES[i.category] ?? (i.category.startsWith('custom-') ? 0.1 : 0);
    const bump = p.task === 'habits' && i.cadence ? 1000 : p.task === 'unusual-growth' ? (i.changePct ?? 0) * 10 : 0;
    return { i, saving: Math.round(i.monthlyAverage * rate), bump };
  }).filter(x => x.saving > 0).sort((a, b) => b.bump + b.saving - (a.bump + a.saving)).slice(0, 4);
  return {
    summary: recs.length
      ? `Fixed rules found ${recs.length} ${recs.length === 1 ? 'area' : 'areas'} where spending looks adjustable, out of about ${inr(p.monthlyExpense)} a month in the data supplied.`
      : 'Fixed rules found no obviously discretionary spending in the data supplied.',
    recommendations: recs.map(({ i, saving }, n) => ({
      ref: i.ref,
      title: `Review ${i.category} spending`,
      detail: `${i.cadence ? `This is a ${i.cadence} pattern. ` : ''}About ${inr(i.monthlyAverage)} a month.${i.changePct && i.changePct > 0 ? ` Latest month is up ${i.changePct}%.` : ''} Cutting part of it could save about ${inr(saving)}.`,
      monthlySaving: saving,
      priority: n === 0 ? 'high' : 'medium',
    })),
  };
}
