// Local intelligence engine. Pure functions over transactions; nothing here touches the network.
import type { Transaction, Category } from './model.ts';

export const monthOf = (date: string) => date.slice(0, 7);
export const live = (txs: Transaction[]) => txs.filter(t => !t.deleted);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const cents = (x: number) => Math.round(x * 100) / 100;

export function totals(txs: Transaction[]) {
  const income = sum(live(txs).filter(t => t.type === 'income').map(t => t.amount));
  const expense = sum(live(txs).filter(t => t.type === 'expense').map(t => t.amount));
  return { income: cents(income), expense: cents(expense), balance: cents(income - expense) };
}

export function byCategory(txs: Transaction[], month?: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of live(txs)) {
    if (t.type !== 'expense' || (month && monthOf(t.date) !== month)) continue;
    out[t.category] = cents((out[t.category] ?? 0) + t.amount);
  }
  return out;
}

export function months(txs: Transaction[]): string[] {
  return [...new Set(live(txs).map(t => monthOf(t.date)))].sort();
}

export function trend(txs: Transaction[]) {
  return months(txs).map(m => {
    const t = totals(txs.filter(x => monthOf(x.date) === m));
    return { month: m, income: t.income, expense: t.expense, savings: t.balance };
  });
}

export function previousMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}

export function monthOverMonth(txs: Transaction[], month: string) {
  const now = byCategory(txs, month), before = byCategory(txs, previousMonth(month));
  return [...new Set([...Object.keys(now), ...Object.keys(before)])].map(category => ({
    category, current: now[category] ?? 0, previous: before[category] ?? 0,
    changePct: before[category] ? Math.round((((now[category] ?? 0) - before[category]) / before[category]) * 100) : null,
  })).sort((a, b) => b.current - a.current);
}

export type Cadence = 'daily' | 'weekly' | 'fortnightly' | 'monthly';
export interface Recurring {
  key: string; category: string; label: string; cadence: Cadence;
  average: number; monthly: number; perMonth: number; ids: string[];
}

const normalise = (d: string) => d.toLowerCase().replace(/[^a-z ]+/g, ' ').trim().replace(/\s+/g, ' ');
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const CADENCES: [Cadence, number, number, number][] = [ // name, min gap, max gap, purchases per month
  ['daily', 1, 2, 30], ['weekly', 6, 8, 4], ['fortnightly', 13, 16, 2], ['monthly', 26, 35, 1],
];

/** Same category and description, at least three times, at a steady interval. */
export function recurring(txs: Transaction[]): Recurring[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of live(txs)) {
    if (t.type !== 'expense') continue;
    const key = `${t.category}|${normalise(t.description)}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const out: Recurring[] = [];
  for (const [key, list] of groups) {
    if (list.length < 3) continue;
    const days = list.map(t => Date.parse(t.date) / 86_400_000).sort((a, b) => a - b);
    const gaps = days.slice(1).map((d, i) => d - days[i]);
    const gap = median(gaps);
    const c = CADENCES.find(([, lo, hi]) => gap >= lo && gap <= hi);
    if (!c || gaps.filter(g => Math.abs(g - gap) <= Math.max(2, gap * 0.2)).length < gaps.length * 0.6) continue;
    const average = cents(sum(list.map(t => t.amount)) / list.length);
    out.push({ key, category: list[0].category, label: list[0].description, cadence: c[0], average, perMonth: c[3], monthly: cents(average * c[3]), ids: list.map(t => t.id) });
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}

/** Purchases far above what is typical for their category (at least 5 samples, over 3x the median). */
export function unusual(txs: Transaction[]) {
  const groups = new Map<string, Transaction[]>();
  for (const t of live(txs)) if (t.type === 'expense') groups.set(t.category, [...(groups.get(t.category) ?? []), t]);
  return [...groups.values()].filter(l => l.length >= 5).flatMap(l => {
    const typical = median(l.map(t => t.amount));
    return l.filter(t => t.amount > typical * 3).map(t => ({ transaction: t, typical }));
  });
}

export function budgetUse(txs: Transaction[], budgets: Record<string, number>, month: string) {
  const spent = byCategory(txs, month);
  return Object.entries(budgets).filter(([, limit]) => limit > 0)
    .map(([category, limit]) => ({ category, limit, spent: spent[category] ?? 0, pct: Math.round(((spent[category] ?? 0) / limit) * 100) }));
}

export const categoryName = (cats: Category[], id: string) => cats.find(c => c.id === id)?.name ?? id;
