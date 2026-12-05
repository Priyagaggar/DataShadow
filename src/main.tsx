import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { start, useStore } from './app/store.ts';
import { Dashboard } from './ui/Dashboard.tsx';
import { Transactions } from './ui/Transactions.tsx';
import { Analytics } from './ui/Analytics.tsx';
import { Assistant } from './ui/Assistant.tsx';
import { Settings } from './ui/Settings.tsx';
import { Hood } from './ui/Hood.tsx';
import { Badge } from './ui/common.tsx';
import { Icon, type IconName } from './ui/Icon.tsx';

const PAGES = { dashboard: ['Dashboard', Dashboard], transactions: ['Transactions', Transactions], analytics: ['Analytics', Analytics], assistant: ['Assistant', Assistant], settings: ['Settings', Settings], protection: ['How your data is protected', Hood] } as const;
type Page = keyof typeof PAGES;
const current = (): Page => (location.hash.slice(1) in PAGES ? location.hash.slice(1) as Page : 'dashboard');

function App() {
  const s = useStore();
  const [page, setPage] = useState(current);
  useEffect(() => { const f = () => setPage(current()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const View = PAGES[page][1];
  useEffect(() => { document.title = `${PAGES[page][0]} · DataShadow`; }, [page]);
  return (
    <div className="mx-auto min-h-screen max-w-6xl px-3 pb-10">
      <button className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:rounded focus:bg-white focus:p-2" onClick={() => document.getElementById('main')?.focus()}>Skip to content</button>
      <header className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-linear-to-r from-indigo-700 to-violet-700 px-4 py-4 text-white shadow-md">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="h-10 w-10 rounded-xl ring-2 ring-white/30" />
          <div><h1 className="text-xl font-bold">DataShadow</h1><p className="text-xs text-indigo-100">Your records stay here. Only what you approve leaves.</p></div>
        </div>
        <div className="flex items-center gap-2">
          <a href="#protection" aria-current={page === 'protection' ? 'page' : undefined} className={`rounded-full px-3 py-1 text-sm font-medium focus-visible:outline-white! ${page === 'protection' ? 'bg-emerald-200 text-emerald-900' : 'bg-white text-emerald-800 hover:bg-emerald-50'}`}>🔒 Your data is protected</a>
          <Badge tone={s.online ? 'green' : 'amber'}>{s.online ? 'Online' : 'Offline'}</Badge>
        </div>
      </header>
      <nav aria-label="Main" className="mb-4 flex justify-between gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm sm:justify-start">
        {Object.entries(PAGES).filter(([id]) => id !== 'protection').map(([id, [label]]) => <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined} className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium whitespace-nowrap sm:flex-row sm:gap-2 sm:px-3 sm:py-2 sm:text-sm ${page === id ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}><Icon name={id as IconName} />{label}</a>)}
      </nav>
      <main id="main" tabIndex={-1}>{s.ready ? <View /> : <p>Loading local data…</p>}</main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
void start();
if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js');
