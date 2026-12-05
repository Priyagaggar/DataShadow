// What the user stands to gain: a savings estimate and progress against a monthly goal.
// Pure functions over records on this device.
import { Level } from '../privacy-engine/index.ts';
import { byCategory, live, monthOf, months, totals } from './analytics.ts';
import { SAVING_RATES } from './insight.ts';
import type { Category, Transaction } from './model.ts';

export interface Cut { category: string; monthlySpend: number; share: number; monthly: number }

const recent = (txs: Transaction[]) => {
  const ms = months(txs).slice(-6);
  return { used: live(txs).filter(t => ms.includes(monthOf(t.date))), count: ms.length };
};

/** An estimate, not a promise: assumes a fixed share of each flexible category can be cut. */
export function savingsEstimate(txs: Transaction[], categories: Category[]) {
  const { used, count } = recent(txs);
  const cuts: Cut[] = Object.entries(byCategory(used)).flatMap(([category, total]) => {
    const cat = categories.find(c => c.id === category);
    const share = SAVING_RATES[category] ?? (cat?.custom && cat.sensitivity < Level.HIGHLY_SENSITIVE ? 0.1 : 0);
    const monthlySpend = Math.round(total / count);
    const monthly = Math.round(monthlySpend * share);
    return monthly > 0 ? [{ category, monthlySpend, share, monthly }] : [];
  }).sort((a, b) => b.monthly - a.monthly);
  const monthly = cuts.reduce((s, c) => s + c.monthly, 0);
  return { months: count, monthly, yearly: monthly * 12, cuts };
}

export function goalProgress(txs: Transaction[], categories: Category[], target: number) {
  const { used, count } = recent(txs);
  const t = totals(used);
  const saved = count ? Math.round(t.balance / count) : 0;
  const gap = Math.max(0, target - saved);
  const plan: Cut[] = [];
  let covered = 0;
  for (const cut of savingsEstimate(txs, categories).cuts) {
    if (covered >= gap) break;
    plan.push(cut);
    covered += cut.monthly;
  }
  return { saved, hasIncome: t.income > 0, gap, pct: target > 0 ? Math.max(0, Math.min(100, Math.round((saved / target) * 100))) : 0, plan, enough: covered >= gap };
}
