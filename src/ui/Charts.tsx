// Small SVG charts. Every value is also written as text, so colour is never the only cue.
import { money } from './common.tsx';

// Validated categorical order (colour-vision separation); three are light, hence the labelled legend.
const SLICES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300'];
const [INCOME, EXPENSE] = SLICES;
const R = 15.915; // circumference of 100, so dash lengths are percentages

export function Donut({ data }: { data: { label: string; value: number }[] }) {
  // Five categories plus a rest slice; more colours would stop being tellable apart.
  const shown = data.length > 6 ? [...data.slice(0, 5), { label: 'Everything else', value: data.slice(5).reduce((s, d) => s + d.value, 0) }] : data;
  const total = shown.reduce((s, d) => s + d.value, 0);
  let start = 0;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 42 42" className="mx-auto h-44 w-44 shrink-0" role="img" aria-label={`Spending of ${money(total)} by category, listed alongside`}>
        {shown.map((d, i) => {
          const pct = (d.value / total) * 100, offset = 25 - start;
          start += pct;
          const length = Math.max(0, pct - (shown.length > 1 ? 0.6 : 0));
          return <circle key={d.label} cx="21" cy="21" r={R} fill="none" stroke={SLICES[i]} strokeWidth="6" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={offset}><title>{`${d.label}: ${money(d.value)} (${Math.round(pct)}%)`}</title></circle>;
        })}
        <text x="21" y="22" textAnchor="middle" fontSize="4" fontWeight="600" fill="#0f172a">{money(Math.round(total))}</text>
      </svg>
      <ul className="min-w-48 grow text-sm">
        {shown.map((d, i) => <li key={d.label} className="flex items-center justify-between gap-3 py-0.5">
          <span className="flex items-center gap-2"><span aria-hidden className="h-3 w-3 shrink-0 rounded-sm" style={{ background: SLICES[i] }} />{d.label}</span>
          <span className="whitespace-nowrap text-slate-600">{money(d.value)} · {Math.round((d.value / total) * 100)}%</span>
        </li>)}
      </ul>
    </div>
  );
}

export function IncomeExpense({ history }: { history: { month: string; income: number; expense: number }[] }) {
  const peak = Math.max(1, ...history.flatMap(h => [h.income, h.expense]));
  const name = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleString('en-IN', { month: 'short', year: '2-digit' });
  return (
    <div>
      <div className="flex gap-4 text-sm">
        {([['Money in', INCOME], ['Money out', EXPENSE]] as const).map(([l, c]) => <span key={l} className="flex items-center gap-2"><span aria-hidden className="h-3 w-3 rounded-sm" style={{ background: c }} />{l}</span>)}
      </div>
      <p className="mt-2 text-xs text-slate-500">Tallest bar: {money(peak)}</p>
      <div className="flex h-40 items-end justify-around gap-2 border-b border-slate-300" role="img" aria-label="Money in and out by month; figures in the table below">
        {history.map(h => <div key={h.month} className="flex h-full items-end gap-0.5">
          {([[h.income, INCOME, 'in'], [h.expense, EXPENSE, 'out']] as const).map(([v, c, l]) => <div key={l} className="w-4 rounded-t" style={{ height: `${(v / peak) * 100}%`, background: c }} title={`${name(h.month)}: ${money(v)} ${l}`} />)}
        </div>)}
      </div>
      <div className="flex justify-around gap-2 text-xs text-slate-600">{history.map(h => <span key={h.month}>{name(h.month)}</span>)}</div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-indigo-700">Show figures</summary>
        <table className="mt-1 w-full"><thead className="text-left text-slate-500"><tr><th>Month</th><th>In</th><th>Out</th></tr></thead>
          <tbody>{history.map(h => <tr key={h.month} className="border-t border-slate-100"><td>{name(h.month)}</td><td>{money(h.income)}</td><td>{money(h.expense)}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}
