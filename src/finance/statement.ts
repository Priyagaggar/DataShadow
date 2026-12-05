// Bank statement import. Runs entirely in the browser; lines above the table (name, address,
// account number, IFSC) are skipped and never stored.
import type { Category, Transaction } from './model.ts';
import { categorizeWith } from './learning.ts';

export const FIELDS = ['date', 'description', 'amount', 'debit', 'credit', 'type', 'category'] as const;
export type Field = (typeof FIELDS)[number];
export type DateOrder = 'dmy' | 'mdy';
/** Column index per field, -1 when absent. */
export type Mapping = Record<Field, number>;
export interface Statement { header: string[]; rows: { line: number; cells: string[] }[]; mapping: Mapping; dateOrder: DateOrder }

const SYNONYMS: Record<Field, string[]> = {
  date: ['date', 'txn date', 'tran date', 'transaction date', 'posting date', 'value date', 'value dt'],
  description: ['description', 'remarks', 'transaction remarks', 'narration', 'particulars', 'details', 'transaction details', 'desc'],
  amount: ['amount', 'transaction amount', 'txn amount'],
  debit: ['debit', 'debit amount', 'withdrawal', 'withdrawals', 'withdrawal amt', 'withdrawal amount', 'paid out', 'money out'],
  credit: ['credit', 'credit amount', 'deposit', 'deposits', 'deposit amt', 'deposit amount', 'paid in', 'money in'],
  type: ['type', 'dr/cr', 'cr/dr', 'transaction type', 'txn type', 'debit/credit'],
  category: ['category'],
};
/** "Withdrawal Amt. (INR)" -> "withdrawal amt" */
const clean = (h: string) => h.replace(/^\uFEFF/, '').toLowerCase().replace(/\(.*?\)|[.₹]|\binr\b|\brs\b/g, ' ').replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();

export function splitTable(text: string): string[][] {
  const sample = text.split('\n').slice(0, 40).join('\n');
  const delimiter = [',', ';', '\t', '|'].map(d => [d, sample.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delimiter) { rows.at(-1)!.push(cell.trim()); cell = ''; }
    else if (c === '\n') { rows.at(-1)!.push(cell.trim()); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return rows;
}

export function guessMapping(header: string[]): Mapping {
  const names = header.map(clean);
  return Object.fromEntries(FIELDS.map(f => {
    // Synonym order is preference order: "date" beats "value date".
    const hit = SYNONYMS[f].find(s => names.includes(s));
    return [f, hit ? names.indexOf(hit) : -1];
  })) as Mapping;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parseDate(raw: string, order: DateOrder = 'dmy'): string | null {
  const s = raw.trim().replace(/[ T]\d{1,2}:\d{2}.*$/, '');
  let y: number, m: number, d: number, x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/))) [d, m, y] = order === 'dmy' ? [+x[1], +x[2], +x[3]] : [+x[2], +x[1], +x[3]];
  else if ((x = s.match(/^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ,]+(\d{4}|\d{2})$/i))) [d, m, y] = [+x[1], MONTHS.indexOf(x[2].toLowerCase()) + 1, +x[3]];
  else return null;
  if (y < 100) y += 2000;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(iso) ? iso : null;
}

function parseAmount(raw = ''): { value: number; mark: 'income' | 'expense' | null } {
  let s = raw.trim();
  const m = s.match(/\s*(cr|dr)\.?$/i);
  const mark = m ? (m[1].toLowerCase() === 'cr' ? 'income' as const : 'expense' as const) : null;
  if (m) s = s.slice(0, -m[0].length);
  const negative = /^\(.*\)$/.test(s.trim());
  s = s.replace(/₹|\brs\.?|\binr\b|[,\s()+]/gi, '');
  const value = s === '' || s === '-' ? 0 : Number(s);
  return { value: negative ? -value : value, mark };
}

function dateOrderOf(values: string[]): DateOrder {
  // Day-first is the default; switch only if some second part cannot be a month.
  return values.some(v => { const x = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/); return !!x && +x[2] > 12; }) ? 'mdy' : 'dmy';
}

export function readStatement(text: string): Statement {
  if (/^(%PDF|PK)/.test(text) || text.includes('\u0000')) throw new Error('This is not a CSV file. Download the statement as CSV from your bank, or save the spreadsheet as CSV.');
  const all = splitTable(text).map((cells, i) => ({ line: i + 1, cells })).filter(r => r.cells.some(c => c));
  if (all.length < 2) throw new Error('The file has no table to import.');
  let at = all.slice(0, 60).findIndex(r => { const m = guessMapping(r.cells); return m.date >= 0 && (m.amount >= 0 || m.debit >= 0 || m.credit >= 0); });
  // Unknown column names: take the first wide row and let the user say what each column is.
  if (at < 0) at = Math.max(0, all.findIndex(r => r.cells.filter(c => c).length >= 3));
  const header = all[at].cells;
  const rows = all.slice(at + 1);
  const mapping = guessMapping(header);
  return { header, rows, mapping, dateOrder: dateOrderOf(rows.map(r => r.cells[mapping.date] ?? '')) };
}

export const mappingProblem = (m: Mapping) =>
  m.date < 0 ? 'Choose the date column.' : m.amount < 0 && m.debit < 0 && m.credit < 0 ? 'Choose an amount column, or the debit and credit columns.' : null;

export function toTransactions(st: Statement, categories: Category[], memory = new Map<string, string>()) {
  const { mapping: m } = st;
  const transactions: Transaction[] = [];
  const errors: string[] = [];
  if (mappingProblem(m)) return { transactions, errors, assumption: null };
  const cell = (c: string[], i: number) => (i >= 0 ? c[i] ?? '' : '');
  const split = m.debit >= 0 || m.credit >= 0;
  const signed = !split && m.type < 0 && st.rows.some(r => parseAmount(cell(r.cells, m.amount)).value < 0);
  let assumed = 0;
  for (const { line, cells } of st.rows) {
    const date = parseDate(cell(cells, m.date), st.dateOrder);
    let amount = 0, type: Transaction['type'] = 'expense';
    if (split) {
      const out = Math.abs(parseAmount(cell(cells, m.debit)).value), into = Math.abs(parseAmount(cell(cells, m.credit)).value);
      amount = out || into;
      type = out ? 'expense' : 'income';
    } else {
      const { value, mark } = parseAmount(cell(cells, m.amount));
      amount = Math.abs(value);
      const word = cell(cells, m.type).trim().toLowerCase().replace(/\.$/, '');
      const stated = /^(cr|credit|income|deposit|c)$/.test(word) ? 'income' : /^(dr|debit|expense|withdrawal|d)$/.test(word) ? 'expense' : mark;
      if (stated) type = stated;
      else if (signed) type = value < 0 ? 'expense' : 'income';
      else assumed++;
    }
    if (!date || !Number.isFinite(amount) || amount === 0) { errors.push(`Line ${line}: no readable date and amount`); continue; }
    const description = cell(cells, m.description).trim().slice(0, 200);
    const given = cell(cells, m.category).trim().toLowerCase();
    transactions.push({
      id: crypto.randomUUID(), date, description, amount, type,
      category: categories.find(c => !c.deleted && (c.id === given || c.name.toLowerCase() === given))?.id ?? categorizeWith(memory, description, type, categories),
      updatedAt: Date.now(),
    });
  }
  return { transactions, errors, assumption: assumed ? `${assumed} row(s) do not say whether money came in or went out; they are treated as expenses.` : null };
}

const keyOf = (t: Transaction) => `${t.date}|${t.amount}|${t.type}|${t.description.toLowerCase().replace(/\s+/g, ' ').trim()}`;

/** Skips only as many copies as already exist, so two identical purchases in one file both count. */
export function withoutDuplicates(incoming: Transaction[], existing: Transaction[]) {
  const have = new Map<string, number>();
  for (const t of existing) if (!t.deleted) have.set(keyOf(t), (have.get(keyOf(t)) ?? 0) + 1);
  const fresh = incoming.filter(t => {
    const n = have.get(keyOf(t)) ?? 0;
    if (n) have.set(keyOf(t), n - 1);
    return !n;
  });
  return { fresh, skipped: incoming.length - fresh.length };
}
