// Local question answering by intent matching. Not a language model, and the UI says so.
import type { Category, Transaction } from './model.ts';
import { byCategory, categoryName, monthOverMonth, months, recurring, totals, trend, unusual } from './analytics.ts';
import { TASK_LABELS, type Task } from './insight.ts';

export interface LocalAnswer { lines: string[]; /** Offered, never automatic. */ remoteTask: Task | null }

const money = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function answerLocally(question: string, txs: Transaction[], cats: Category[]): LocalAnswer {
  const q = question.toLowerCase();
  const ms = months(txs);
  const month = ms.at(-1);
  if (!month) return { lines: ['There are no transactions yet.'], remoteTask: null };
  const name = (id: string) => categoryName(cats, id);

  if (/unusual|anomal|strange/.test(q)) {
    const u = unusual(txs);
    return { lines: u.length ? u.map(x => `${x.transaction.date}: ${x.transaction.description}, ${money(x.transaction.amount)} (typical ${money(x.typical)})`) : ['Nothing unusual: no purchase is more than 3x the typical amount for its category.'], remoteTask: 'unusual-growth' };
  }
  if (/increas|rising|grow|going up/.test(q)) {
    const up = monthOverMonth(txs, month).filter(r => r.changePct !== null && r.changePct > 0);
    return { lines: up.length ? up.map(r => `${name(r.category)}: up ${r.changePct}% (${money(r.previous)} → ${money(r.current)})`) : ['No category rose compared with the previous month.'], remoteTask: 'unusual-growth' };
  }
  if (/recurring|habit|subscription|reconsider/.test(q)) {
    const r = recurring(txs);
    return { lines: r.length ? r.map(x => `${x.label}: ${x.cadence}, about ${money(x.average)} each, ${money(x.monthly)} a month`) : ['No recurring pattern yet (at least 3 steady repeats are needed).'], remoteTask: 'habits' };
  }
  if (/budget/.test(q)) {
    const totalsByCat = byCategory(txs);
    return { lines: Object.entries(totalsByCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${name(c)}: ${money((v / ms.length) * 0.95)} a month (5% under your average)`), remoteTask: 'budget' };
  }
  if (/potential|saving|save/.test(q)) {
    const t = trend(txs);
    const avg = t.reduce((s, x) => s + x.savings, 0) / t.length;
    const habit = recurring(txs).reduce((s, x) => s + (['housing', 'utilities', 'medical', 'education'].includes(x.category) ? 0 : x.monthly), 0);
    return { lines: [`Average monthly savings: ${money(avg)}.`, `Adjustable recurring spend: ${money(habit)} a month.`], remoteTask: 'savings' };
  }
  if (/most|top|biggest|where.*spend/.test(q)) {
    const top = Object.entries(byCategory(txs)).sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { lines: top.map(([c, v]) => `${name(c)}: ${money(v)}`), remoteTask: 'savings' };
  }
  const t = totals(txs);
  return {
    lines: ['I match a fixed set of questions on this device (most spending, increases, recurring habits, savings, unusual spending, budget).',
      `Overall: income ${money(t.income)}, expenses ${money(t.expense)}, balance ${money(t.balance)}.`,
      `For a server analysis, pick one: ${Object.values(TASK_LABELS).join(' / ')}`],
    remoteTask: 'savings',
  };
}
