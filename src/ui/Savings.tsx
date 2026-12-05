import { useState } from 'react';
import { useStore, setGoal } from '../app/store.ts';
import { useComputation } from './useComputation.ts';
import { OPERATIONS, type Transaction } from '../finance/model.ts';
import { goalProgress, savingsEstimate, type Cut } from '../finance/savings.ts';
import { categoryName } from '../finance/analytics.ts';
import { Button, Card, input, money } from './common.tsx';

function Cuts({ list }: { list: Cut[] }) {
  const s = useStore();
  return (
    <ul className="mt-2 text-sm">
      {list.map(c => <li key={c.category} className="flex justify-between gap-3 border-b border-slate-100 py-1 last:border-0">
        <span>{categoryName(s.categories, c.category)}: spend {Math.round(c.share * 100)}% less of about {money(c.monthlySpend)}</span>
        <b className="whitespace-nowrap text-emerald-700">{money(c.monthly)}/month</b>
      </li>)}
    </ul>
  );
}

export function Savings({ txs }: { txs: Transaction[] }) {
  const s = useStore();
  const [draft, setDraft] = useState('');
  const { estimate, goal } = useComputation(OPERATIONS.budget, () => ({
    estimate: savingsEstimate(txs, s.categories),
    goal: goalProgress(txs, s.categories, s.goal),
  }), [txs, s.categories, s.goal], 'Savings estimate and goal', txs.length > 0);

  if (!txs.length) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="What you could save" className="border-emerald-300! bg-linear-to-br from-emerald-50 to-white">
        <div data-testid="savings-estimate">
          {estimate.yearly > 0 ? <>
            <p className="text-3xl font-bold text-emerald-700">About {money(estimate.yearly)} a year</p>
            <Cuts list={estimate.cuts.slice(0, 3)} />
            <p className="mt-2 text-xs text-slate-500">An estimate from {estimate.months} month{estimate.months > 1 ? 's' : ''} of records, if you trim flexible spending by the shares shown{estimate.cuts.length > 3 && ' (and smaller amounts elsewhere)'}. Not a promise.</p>
          </> : <p className="text-sm">No flexible spending found yet.</p>}
        </div>
      </Card>
      <Card title="Savings goal">
        <div data-testid="goal">
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void setGoal(Math.max(0, Number(draft) || 0)); setDraft(''); }}>
            <input className={input} type="number" min="0" aria-label="Monthly savings goal (₹)" placeholder={s.goal ? `Current goal ${money(s.goal)} a month` : 'How much to save each month (₹)'} value={draft} onChange={e => setDraft(e.target.value)} />
            <Button type="submit" className="whitespace-nowrap" disabled={!draft}>Set goal</Button>
          </form>
          {s.goal > 0 && (!goal.hasIncome ? <p className="mt-2 text-sm">Add your income to see progress.</p> : <>
            <p className="mt-2 text-sm">On average you {goal.saved < 0 ? `overspend by ${money(-goal.saved)}` : `save ${money(goal.saved)}`} a month. Goal: {money(s.goal)}.</p>
            <div className="mt-1 h-2 rounded bg-slate-100" role="progressbar" aria-label="Goal progress" aria-valuenow={goal.pct} aria-valuemin={0} aria-valuemax={100}><div className="h-2 rounded bg-emerald-500" style={{ width: `${goal.pct}%` }} /></div>
            {goal.gap === 0 ? <p className="mt-2 text-sm text-emerald-700">You are meeting this goal.</p> : <>
              <p className="mt-2 text-sm">{money(goal.gap)} a month short. {goal.enough ? 'These changes would close the gap:' : 'Trimming flexible spending alone would not close the gap.'}</p>
              <Cuts list={goal.plan} />
            </>}
            <button className="mt-2 text-xs text-slate-500 underline" onClick={() => void setGoal(0)}>Remove goal</button>
          </>)}
        </div>
      </Card>
    </div>
  );
}
