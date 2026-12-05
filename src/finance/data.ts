// Synthetic demo data.
import { categorize, type Category, type Transaction } from './model.ts';

export function demoTransactions(categories: Category[], today = new Date()): Transaction[] {
  const day = (ago: number) => new Date(today.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
  const rows: [number, string, number][] = [];
  for (const m of [0, 1, 2]) {
    rows.push([m * 30 + 2, 'Salary credit', 60000], [m * 30 + 3, 'House rent', 15000], [m * 30 + 6, 'Electricity bill', 1450 - m * 120],
      [m * 30 + 9, 'Netflix subscription', 499], [m * 30 + 11, 'DMart groceries', 3200 - m * 200], [m * 30 + 14, 'Apollo pharmacy medicine', 640], [m * 30 + 17, 'Uber cab', 380]);
  }
  for (let w = 0; w < 8; w++) rows.push([w * 7 + 1, 'Cigarette purchase', 100]);
  rows.push([4, 'Zomato dinner', 720], [12, 'Cafe coffee', 260], [20, 'Amazon headphones', 2499], [33, 'Zomato dinner', 540]);
  return rows.map(([ago, description, amount]) => ({
    id: crypto.randomUUID(), date: day(ago), description, amount,
    type: description.startsWith('Salary') ? 'income' as const : 'expense' as const,
    category: categorize(description, categories), updatedAt: Date.now(), demo: true,
  }));
}

