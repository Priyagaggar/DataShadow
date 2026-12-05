import { useMemo } from 'react';
import { useStore, loadDemo, removeDemo } from './actions.ts';
import { Savings } from './Savings.tsx';
import { Welcome } from './Welcome.tsx';
import { Donut, IncomeExpense } from './Charts.tsx';
import { useComputation } from './useComputation.ts';
import { OPERATIONS } from '../finance/model.ts';
import { byCategory, categoryName, live, months, totals, trend } from '../finance/analytics.ts';
import { Badge, Button, Card, Empty, Stat, money, monthName, when } from './common.tsx';

export function Dashboard() {
  const s = useStore();
  const txs = useMemo(() => live(s.transactions), [s.transactions]);
  const { month, all, now, cats, history } = useComputation(OPERATIONS.totals, () => {
    const month = months(txs).at(-1);
    return {
      month, all: totals(txs), now: totals(txs.filter(t => month && t.date.startsWith(month))),
      cats: Object.entries(byCategory(txs, month)).sort((a, b) => b[1] - a[1]), history: trend(txs).slice(-6),
    };
  }, [txs], 'Dashboard totals and trend', txs.length > 0);
  const queued = s.insights.filter(i => i.status === 'queued').length;
  const hasDemo = txs.some(t => t.demo);

  if (!txs.length) return <Welcome />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={s.online ? 'green' : 'amber'}>{s.online ? 'Online' : 'Offline, everything local still works'}</Badge>
        <Badge tone="blue">Records stored on this device</Badge>
        <Badge tone={s.session && s.vaultKey ? (s.pendingSync ? 'amber' : 'green') : 'grey'}>
          {s.session && s.vaultKey ? (s.pendingSync ? 'Backup: changes pending' : `Backed up (encrypted)${s.lastSync ? ` · ${when(s.lastSync)}` : ''}`) : 'Cloud backup off'}
        </Badge>
        {queued > 0 && <Badge tone="amber">{queued} analysis request(s) queued</Badge>}
        <span className="grow" />
        {hasDemo ? <Button variant="ghost" onClick={() => void removeDemo()}>Remove demo data</Button>
          : <Button variant="ghost" onClick={() => void loadDemo()}>Load demo data</Button>}
      </div>
      {hasDemo && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Synthetic demo records are loaded. They are not real data.</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon="balance" label="Total balance" value={money(all.balance)} />
        <Stat icon="income" label={`Income, ${monthName(month ?? '')}`} value={money(now.income)} tone="text-emerald-700" />
        <Stat icon="expense" label={`Expenses, ${monthName(month ?? '')}`} value={money(now.expense)} tone="text-rose-700" />
        <Stat icon="savings" label={`Savings, ${monthName(month ?? '')}`} value={money(now.balance)} />
      </div>
      <Savings txs={txs} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Spending by category (latest month)">
          {cats.length ? <Donut data={cats.map(([c, v]) => ({ label: categoryName(s.categories, c), value: v }))} /> : <Empty>No spending in the latest month.</Empty>}
        </Card>
        <Card title="Money in and out">
          <IncomeExpense history={history} />
        </Card>
      </div>
      <Card title="Recent transactions">
        {txs.length ? [...txs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map(t => (
          <div key={t.id} className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0">
            <span>{t.date} · {t.description || categoryName(s.categories, t.category)}</span>
            <span className={t.type === 'income' ? 'text-emerald-700' : ''}>{t.type === 'income' ? '+' : '−'}{money(t.amount)}</span>
          </div>
        )) : <Empty>No transactions.</Empty>}
      </Card>
    </div>
  );
}
