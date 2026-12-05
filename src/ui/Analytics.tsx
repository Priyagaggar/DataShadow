import { useMemo, useState } from 'react';
import { useStore, setBudgets, perform } from '../app/store.ts';
import { useComputation } from './useComputation.ts';
import { OPERATIONS, isSensitiveCategory } from '../finance/model.ts';
import { budgetUse, categoryName, live, monthOverMonth, months, recurring, totals, trend, unusual } from '../finance/analytics.ts';
import { Bar, Button, Card, Empty, Scroll, input, money, monthName } from './common.tsx';

export function Analytics() {
  const s = useStore();
  const txs = useMemo(() => live(s.transactions), [s.transactions]);
  const all = months(txs);
  const [picked, setMonth] = useState('');
  const month = picked || all.at(-1) || '';
  const has = txs.length > 0;
  const { report, changes, history } = useComputation(OPERATIONS.totals,
    () => ({ report: totals(txs.filter(t => t.date.startsWith(month))), changes: monthOverMonth(txs, month), history: trend(txs) }),
    [txs, month], 'Monthly report', has);
  const { patterns, odd } = useComputation(OPERATIONS.recurring, () => ({ patterns: recurring(txs), odd: unusual(txs) }), [txs], 'Recurring and unusual purchases', has);
  const budgets = useComputation(OPERATIONS.budget, () => budgetUse(txs, s.budgets, month), [txs, s.budgets, month], 'Budget utilisation', has);
  const sensitive = useComputation(OPERATIONS.sensitive, () => s.categories.filter(c => !c.deleted && isSensitiveCategory(c))
    .map(c => ({ c, list: txs.filter(t => t.type === 'expense' && t.category === c.id), pattern: patterns.find(p => p.category === c.id) }))
    .filter(x => x.list.length), [txs, s.categories, patterns], 'Sensitive spending detection', has);
  const [budgetCat, setBudgetCat] = useState('dining');
  const [budgetValue, setBudgetValue] = useState('');
  const [fx, setFx] = useState({ amount: '100', rate: '85' });
  const [converted, setConverted] = useState<number | null>(null);

  if (!txs.length) return <Empty>Add transactions to see reports. Everything here is computed on this device.</Empty>;

  const download = () => {
    const url = URL.createObjectURL(new Blob([['category,current,previous,changePct', ...changes.map(r => `"${categoryName(s.categories, r.category).replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}",${r.current},${r.previous},${r.changePct ?? ''}`)].join('\n')], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: `report-${month}.csv` }).click();
    URL.revokeObjectURL(url);
    perform(OPERATIONS.totals, () => null, `Exported ${month} report`);
  };

  return (
    <div className="space-y-4">
      <Card title="Monthly report" aside={<div className="flex gap-2"><select className={input} aria-label="Month" value={month} onChange={e => setMonth(e.target.value)}>{all.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select><Button variant="ghost" onClick={download}>Export</Button></div>}>
        <p className="mb-2 text-sm">Income <b>{money(report.income)}</b> · Expenses <b data-testid="report-expense">{money(report.expense)}</b> · Savings <b>{money(report.balance)}</b></p>
        <Scroll><table className="w-full text-sm"><thead className="text-left text-slate-500"><tr><th>Category</th><th>This month</th><th>Previous</th><th>Change</th></tr></thead>
          <tbody>{changes.map(r => <tr key={r.category} className="border-t border-slate-100"><td className="py-1">{categoryName(s.categories, r.category)}</td><td>{money(r.current)}</td><td>{money(r.previous)}</td><td className={(r.changePct ?? 0) > 0 ? 'text-rose-700' : 'text-emerald-700'}>{r.changePct === null ? 'new' : `${r.changePct}%`}</td></tr>)}</tbody></table></Scroll>
      </Card>

      <Card title="Private spending (worked out on this device)">
        {sensitive.length ? <div className="grid gap-3 sm:grid-cols-2">{sensitive.map(({ c, list, pattern }) => (
          <div key={c.id} className="rounded-xl border border-slate-200 p-3 text-sm" data-testid={`sensitive-${c.id}`}>
            <div className="flex items-center justify-between"><b>{c.name}</b></div>
            {pattern ? <p className="mt-1">{pattern.cadence} pattern · average {money(pattern.average)} · about {money(pattern.monthly)} a month ({pattern.perMonth} purchases)</p>
              : <p className="mt-1 text-slate-500">No steady recurring pattern.</p>}
            <p className="text-slate-500">{list.length} purchase(s), {money(list.reduce((a, t) => a + t.amount, 0))} in total</p>
            <p className="mt-1 text-xs">{s.share.shareSensitive.includes(c.id) ? 'Only a rounded total may be shared, and only if you approve.' : 'Never shared (your setting).'}</p>
          </div>))}</div> : <Empty>No sensitive spending detected.</Empty>}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Recurring purchases">
          {patterns.length ? patterns.map(p => <div key={p.key} className="flex justify-between border-b border-slate-100 py-1.5 text-sm last:border-0"><span>{p.label} · {p.cadence}</span><span>{money(p.monthly)}/month</span></div>) : <Empty>Needs three or more steady repeats.</Empty>}
        </Card>
        <Card title="Unusual spending">
          {odd.length ? odd.map(o => <div key={o.transaction.id} className="py-1 text-sm">{o.transaction.date} · {o.transaction.description}: <b>{money(o.transaction.amount)}</b> vs typical {money(o.typical)}</div>) : <Empty>Nothing above 3x the typical amount.</Empty>}
        </Card>
        <Card title={`Budgets for ${monthName(month)}`}>
          {budgets.map(b => <Bar key={b.category} label={categoryName(s.categories, b.category)} value={b.spent} max={b.limit} note={`${money(b.spent)} of ${money(b.limit)} (${b.pct}%)`} tone={b.pct > 100 ? 'bg-rose-500' : 'bg-emerald-500'} />)}
          <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); void setBudgets({ ...s.budgets, [budgetCat]: Math.max(0, Number(budgetValue)) }); setBudgetValue(''); }}>
            <select className={input} aria-label="Budget category" value={budgetCat} onChange={e => setBudgetCat(e.target.value)}>{s.categories.filter(c => !c.deleted && c.id !== 'salary').map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <input className={input} type="number" min="0" placeholder="Monthly limit (0 removes)" aria-label="Monthly limit" value={budgetValue} onChange={e => setBudgetValue(e.target.value)} required />
            <Button type="submit">Set</Button>
          </form>
        </Card>
        <Card title="Savings trend">
          {history.slice(-6).map(t => <Bar key={t.month} label={monthName(t.month)} value={Math.max(0, t.savings)} max={Math.max(1, ...history.map(x => x.savings))} note={money(t.savings)} tone="bg-emerald-500" />)}
        </Card>
        <Card title="Currency converter">
          <form className="flex gap-2 text-sm" onSubmit={e => { e.preventDefault(); setConverted(perform(OPERATIONS.convert, () => Number(fx.amount) * Number(fx.rate), 'Converted an amount')); }}>
            <input className={input} type="number" aria-label="Foreign amount" value={fx.amount} onChange={e => { setFx({ ...fx, amount: e.target.value }); setConverted(null); }} />
            <input className={input} type="number" aria-label="Rate in rupees" value={fx.rate} onChange={e => { setFx({ ...fx, rate: e.target.value }); setConverted(null); }} />
            <Button type="submit">Convert</Button>
          </form>
          <p className="mt-2 text-sm">{converted !== null && <>= <b>{money(converted)}</b>. </>}Enter your own rate; no live rate service is contacted.</p>
        </Card>
        <Card title="Money basics">
          <details onToggle={e => { if (e.currentTarget.open) perform(OPERATIONS.learn, () => null, 'Showed built-in education'); }}><summary className="cursor-pointer text-sm">Show basics</summary><ul className="list-disc pl-5 text-sm text-slate-700"><li>An emergency fund of 3 to 6 months of expenses is a common starting target.</li><li>The 50/30/20 guideline splits take-home pay into needs, wants and savings.</li><li>High-interest debt usually deserves repayment before investing.</li></ul></details>
        </Card>
      </div>
    </div>
  );
}
