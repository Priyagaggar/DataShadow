// First visit: say what the app is for and offer three ways to start.
import { loadDemo } from './actions.ts';
import { Button, Card } from './common.tsx';
import { Icon } from './Icon.tsx';

const POINTS = [
  ['analytics', 'See patterns', 'Totals and repeating purchases'],
  ['savings', 'Find savings', 'An estimate and a monthly goal'],
  ['settings', 'Stay in control', 'You decide what is ever sent'],
] as const;

const link = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50';

export function Welcome() {
  return (
    <Card className="mx-auto max-w-2xl bg-linear-to-b from-indigo-50 to-white text-center">
      <div data-testid="welcome" className="py-4">
        <img src="/icon.svg" alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl shadow-md" />
        <h2 className="text-2xl font-bold">See where your money goes, without handing it over</h2>
        <p className="mt-2 text-slate-600">Add your spending to get totals, repeating purchases and what you could save. Your transactions stay on this device.</p>
        <ul className="mt-5 grid gap-3 sm:grid-cols-3">
          {POINTS.map(([icon, title, text]) => <li key={title} className="rounded-xl border border-slate-200 bg-white p-3">
            <span className="mx-auto mb-2 flex w-fit rounded-lg bg-indigo-50 p-2 text-indigo-600"><Icon name={icon} className="h-5 w-5" /></span>
            <b className="block text-sm">{title}</b><span className="text-xs text-slate-500">{text}</span>
          </li>)}
        </ul>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Button onClick={() => void loadDemo()}>Try with sample data</Button>
          <a className={link} href="#transactions">Import a bank statement (CSV)</a>
          <a className={link} href="#transactions">Add one by hand</a>
        </div>
        <p className="mt-4 text-xs text-slate-500">Sample data is made up and can be removed in one click. Restoring a backup? Go to <a className="underline" href="#settings">Settings</a>.</p>
      </div>
    </Card>
  );
}
