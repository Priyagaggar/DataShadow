import { useState } from 'react';
import { useStore, saveTransactions } from '../app/store.ts';
import { FIELDS, mappingProblem, toTransactions, withoutDuplicates, type Field, type Statement } from '../finance/statement.ts';
import { learned } from '../finance/learning.ts';
import { categoryName, totals } from '../finance/analytics.ts';
import { Button, Scroll, input, money } from './common.tsx';

const LABELS: Record<Field, string> = { date: 'Date', description: 'Description', amount: 'Amount', debit: 'Debit (money out)', credit: 'Credit (money in)', type: 'Debit/credit marker', category: 'Category' };

export function ImportPreview({ statement, onDone }: { statement: Statement; onDone: (message: string) => void }) {
  const s = useStore();
  const [st, setSt] = useState(statement);
  const [busy, setBusy] = useState(false);
  const problem = mappingProblem(st.mapping);
  const { transactions, errors, assumption } = toTransactions(st, s.categories, learned(s.transactions, s.categories));
  const { fresh, skipped } = withoutDuplicates(transactions, s.transactions);
  const sum = totals(fresh);

  async function confirm() {
    setBusy(true);
    await saveTransactions(fresh, 'Imported');
    onDone(`Imported ${fresh.length} transaction(s).${skipped ? ` Skipped ${skipped} already present.` : ''}${errors.length ? ` Could not read ${errors.length} line(s).` : ''}`);
  }

  return (
    <div className="mb-4 rounded-xl border-2 border-indigo-300 p-3 text-sm" role="dialog" aria-label="Import preview">
      <h3 className="font-semibold">Check your statement before importing</h3>
      <p className="text-slate-500">Read on this device. Account details above the table are not saved.</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-4">
        {FIELDS.map(f => <label key={f}>{LABELS[f]}
          <select className={input} aria-label={`${LABELS[f]} column`} value={st.mapping[f]} onChange={e => setSt({ ...st, mapping: { ...st.mapping, [f]: Number(e.target.value) } })}>
            <option value={-1}>None</option>{st.header.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
          </select></label>)}
        <label>Date style<select className={input} value={st.dateOrder} onChange={e => setSt({ ...st, dateOrder: e.target.value as Statement['dateOrder'] })}><option value="dmy">Day first (31/12)</option><option value="mdy">Month first (12/31)</option></select></label>
      </div>
      {problem ? <p className="mt-2 text-rose-700">{problem}</p> : <>
        <p className="mt-2" data-testid="import-summary"><b>{fresh.length}</b> new transaction(s): {money(sum.income)} in, {money(sum.expense)} out.
          {skipped > 0 && ` ${skipped} already present will be skipped.`}{errors.length > 0 && ` ${errors.length} line(s) cannot be read.`}</p>
        {assumption && <p className="text-amber-700">{assumption}</p>}
        <Scroll><table className="mt-2 w-full"><thead className="text-left text-slate-500"><tr><th>Date</th><th>Description</th><th>Category</th><th>In/out</th><th className="text-right">Amount</th></tr></thead>
          <tbody>{fresh.slice(0, 5).map(t => <tr key={t.id} className="border-t border-slate-100"><td className="whitespace-nowrap">{t.date}</td><td className="px-2">{t.description}</td><td>{categoryName(s.categories, t.category)}</td><td>{t.type === 'income' ? 'In' : 'Out'}</td><td className="text-right">{money(t.amount)}</td></tr>)}</tbody></table></Scroll>
      </>}
      <div className="mt-3 flex gap-2">
        <Button disabled={busy || !!problem || !fresh.length} onClick={() => void confirm()}>Import</Button>
        <Button variant="ghost" onClick={() => onDone('Import cancelled.')}>Cancel</Button>
      </div>
    </div>
  );
}
