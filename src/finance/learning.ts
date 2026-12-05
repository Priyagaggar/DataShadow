// Remembers category corrections. The memory is the corrected records themselves, so it needs no
// extra storage, travels inside the encrypted backup and disappears when the records do.
import { categorize, type Category, type Transaction } from './model.ts';

// Words that describe how money moved rather than who received it.
const NOISE = new Set(['upi', 'neft', 'imps', 'rtgs', 'pos', 'ach', 'ecs', 'atm', 'dr', 'cr', 'ref', 'txn', 'to', 'by', 'from', 'payment', 'paid', 'purchase', 'transfer']);

/** "UPI/4821/DMart groceries/x@bank" and "DMart Groceries" give the same key. Empty means too vague to learn. */
export function merchantKey(description: string): string {
  const key = description.toLowerCase().split(/[\s/\\|,:;_-]+/)
    .filter(w => !/[\d@]/.test(w))
    .map(w => w.replace(/[^\p{L}]/gu, ''))
    .filter(w => w && !NOISE.has(w))
    .join(' ');
  return key.length >= 3 ? key : '';
}

/** Merchant to category, from corrected records. The newest correction wins. */
export function learned(txs: Transaction[], categories: Category[]): Map<string, string> {
  const exists = new Set(categories.filter(c => !c.deleted).map(c => c.id));
  const out = new Map<string, string>();
  for (const t of [...txs].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const key = t.corrected && !t.deleted && exists.has(t.category) ? merchantKey(t.description) : '';
    if (key) out.set(`${t.type}|${key}`, t.category);
  }
  return out;
}

export const categorizeWith = (memory: Map<string, string>, description: string, type: Transaction['type'], categories: Category[]) =>
  memory.get(`${type}|${merchantKey(description)}`) ?? categorize(description, categories);

/** Other records from the same merchant that are filed differently. */
export function similarTo(t: Transaction, all: Transaction[]): Transaction[] {
  const key = merchantKey(t.description);
  return key ? all.filter(x => x.id !== t.id && !x.deleted && x.type === t.type && x.category !== t.category && merchantKey(x.description) === key) : [];
}
