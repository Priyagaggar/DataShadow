import { useState, type FormEvent } from 'react';
import { useStore, saveTransactions, deleteTransactions, saveCategory, deleteCategory } from '../app/store.ts';
import { isSensitiveCategory, type Transaction } from '../finance/model.ts';
import { categorizeWith, learned, similarTo } from '../finance/learning.ts';
import { categoryName, live } from '../finance/analytics.ts';
import { readStatement, type Statement } from '../finance/statement.ts';
import { ImportPreview } from './ImportPreview.tsx';
import { Level } from '../privacy-engine/index.ts';
import { Badge, Button, Card, Empty, Field, Scroll, input, money } from './common.tsx';

const today = () => new Date().toLocaleDateString('en-CA');
const blank = () => ({ id: '', date: today(), description: '', amount: '', type: 'expense' as Transaction['type'], category: '' });

export function Transactions() {
  const s = useStore();
  const cats = s.categories.filter(c => !c.deleted);
  const [form, setForm] = useState(blank);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<{ key: number; statement: Statement } | null>(null);
  const noCat = { id: '', name: '', keywords: '', sensitive: false };
  const [newCat, setNewCat] = useState(noCat);

  const [applySimilar, setApplySimilar] = useState(true);
  const auto = categorizeWith(learned(s.transactions, s.categories), form.description, form.type, s.categories);
  const chosen = form.category || auto;
  const editing = s.transactions.find(t => t.id === form.id);
  const changed = !!editing && editing.category !== chosen;
  const similar = changed ? similarTo({ ...editing, description: form.description.trim(), type: form.type, category: chosen }, s.transactions) : [];
  const isSensitive = cats.some(c => c.id === chosen && isSensitiveCategory(c));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!(amount > 0) || !form.date) return setMessage('Enter a date and an amount above zero.');
    const now = Date.now();
    const record: Transaction = { ...editing, id: form.id || crypto.randomUUID(), date: form.date, description: form.description.trim(), amount, type: form.type, category: chosen, updatedAt: now };
    if (changed) record.corrected = applySimilar;
    const others = applySimilar ? similar.map(t => ({ ...t, category: chosen, corrected: true, updatedAt: now })) : [];
    await saveTransactions([record, ...others]);
    setForm(blank()); setApplySimilar(true);
    setMessage(`Saved on this device.${others.length ? ` Also moved ${others.length} similar transaction(s).` : ''}`);
  }

  async function importCsv(file: File) {
    setPending(null); setMessage('');
    try { setPending({ key: Date.now(), statement: readStatement(await file.text()) }); } catch (e) { setMessage((e as Error).message); }
  }

  async function addCategory(e: FormEvent) {
    e.preventDefault();
    const name = newCat.name.trim();
    if (!name) return;
    await saveCategory({ id: newCat.id || crypto.randomUUID(), name, keywords: newCat.keywords.split(',').map(k => k.trim()).filter(Boolean), sensitivity: newCat.sensitive ? Level.HIGHLY_SENSITIVE : Level.SENSITIVE, custom: true, updatedAt: Date.now() });
    setNewCat(noCat);
  }

  const rows = live(s.transactions)
    .filter(t => (!filter || t.category === filter) && `${t.description} ${t.date} ${t.amount}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="space-y-4">
      <Card title={form.id ? 'Edit transaction' : 'Add transaction'}>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Date"><input className={input} type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} required /></Field>
          <Field label="Description"><input className={input} value={form.description} maxLength={200} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label="Amount (₹)"><input className={input} type="number" min="0.01" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} required /></Field>
          <Field label="Type"><select className={input} value={form.type} onChange={e => setForm({ ...form, type: e.target.value as Transaction['type'] })}><option value="expense">Expense</option><option value="income">Income</option></select></Field>
          <Field label="Category"><select className={input} value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
            <option value="">Auto: {categoryName(cats, auto)}</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></Field>
          <div className="flex items-end gap-2"><Button type="submit">{form.id ? 'Update' : 'Add'}</Button>{form.id && <Button variant="ghost" onClick={() => setForm(blank())}>Cancel</Button>}</div>
        </form>
        {changed && <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={applySimilar} onChange={e => setApplySimilar(e.target.checked)} />Use this category for similar transactions, now and in future{similar.length > 0 && ` (${similar.length} to move)`}</label>}
        {form.description && isSensitive && <p className="mt-2 text-xs"><Badge tone="amber">Sensitive</Badge> Treated as private spending.</p>}
        {message && <p className="mt-2 text-sm text-indigo-700" role="status">{message}</p>}
      </Card>

      <Card title={`Transactions (${rows.length})`} aside={
        <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Import bank statement (CSV)
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ''; }} />
        </label>}>
        {pending && <ImportPreview key={pending.key} statement={pending.statement} onDone={m => { setPending(null); setMessage(m); }} />}
        {message && !pending && <p className="mb-2 text-sm text-indigo-700">{message}</p>}
        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <input className={input} placeholder="Search description, date, amount" aria-label="Search" value={query} onChange={e => setQuery(e.target.value)} />
          <select className={input} aria-label="Filter by category" value={filter} onChange={e => setFilter(e.target.value)}><option value="">All categories</option>{cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </div>
        {rows.length ? <Scroll><table className="w-full text-sm">
          <thead className="text-left text-slate-500"><tr><th className="py-1">Date</th><th>Description</th><th>Category</th><th className="text-right">Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.slice(0, 300).map(t => (
            <tr key={t.id} className="border-t border-slate-100">
              <td className="py-1.5 whitespace-nowrap">{t.date}</td><td className="px-2">{t.description}</td><td>{categoryName(s.categories, t.category)}</td>
              <td className={`text-right whitespace-nowrap ${t.type === 'income' ? 'text-emerald-700' : ''}`}>{money(t.amount)}</td>
              <td className="pl-2 text-right whitespace-nowrap">
                <button className="mr-2 text-indigo-700" onClick={() => { setForm({ ...t, amount: String(t.amount) }); scrollTo(0, 0); }}>Edit</button>
                <button className="text-rose-700" onClick={() => confirm('Delete this transaction?') && void deleteTransactions([t])}>Delete</button>
              </td>
            </tr>))}</tbody>
        </table></Scroll> : <Empty>No matching transactions.</Empty>}
        {rows.length > 300 && <p className="mt-2 text-xs text-slate-500">Showing the newest 300. Use search to narrow.</p>}
      </Card>

      <Card title="Custom categories">
        <form onSubmit={addCategory} className="grid items-end gap-3 sm:grid-cols-4">
          <Field label="Name"><input className={input} value={newCat.name} onChange={e => setNewCat({ ...newCat, name: e.target.value })} required /></Field>
          <Field label="Keywords (comma separated)"><input className={input} value={newCat.keywords} onChange={e => setNewCat({ ...newCat, keywords: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={newCat.sensitive} onChange={e => setNewCat({ ...newCat, sensitive: e.target.checked })} />Highly sensitive</label>
          <div className="flex gap-2"><Button type="submit">{newCat.id ? 'Save category' : 'Add category'}</Button>{newCat.id && <Button variant="ghost" onClick={() => setNewCat(noCat)}>Cancel</Button>}</div>
        </form>
        {cats.filter(c => c.custom).map(c => (
          <div key={c.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <b>{c.name}</b><span className="text-slate-500">{c.keywords.join(', ')}</span>
            <button className="text-indigo-700" onClick={() => setNewCat({ id: c.id, name: c.name, keywords: c.keywords.join(', '), sensitive: c.sensitivity >= Level.HIGHLY_SENSITIVE })}>Edit category</button>
            <button className="text-rose-700" onClick={() => { if (confirm(`Delete ${c.name}? Its transactions move to Other.`)) { setNewCat(noCat); void deleteCategory(c); } }}>Delete category</button>
          </div>
        ))}
        <p className="mt-2 text-xs text-slate-500">Your category names are never sent. These categories are left out of advice requests unless you allow them on the Privacy page.</p>
      </Card>
    </div>
  );
}
