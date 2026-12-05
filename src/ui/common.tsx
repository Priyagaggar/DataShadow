import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import { LEVEL_NAMES, type Level } from '../privacy-engine/index.ts';

export const money = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/** "2026-12" -> "December 2026" */
export const monthName = (m: string) => (m ? new Date(`${m}-01T00:00:00`).toLocaleString('en-IN', { month: 'long', year: 'numeric' }) : '');
export const when = (t: number) => new Date(t).toLocaleString();

export const Card = ({ title, aside, children, className = '' }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${className}`}>
    {title && <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{title}</h2>{aside}</div>}
    {children}
  </section>
);

export const Stat = ({ label, value, tone = '', icon }: { label: string; value: ReactNode; tone?: string; icon?: IconName }) => (
  <Card>
    <div className="flex items-start justify-between gap-2">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      {icon && <span className="rounded-lg bg-indigo-50 p-1.5 text-indigo-600"><Icon name={icon} /></span>}
    </div>
    <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
  </Card>
);

const TONES = { green: 'bg-emerald-100 text-emerald-800', amber: 'bg-amber-100 text-amber-800', red: 'bg-rose-100 text-rose-800', blue: 'bg-indigo-100 text-indigo-800', grey: 'bg-slate-100 text-slate-700' };
export const Badge = ({ tone = 'grey', children }: { tone?: keyof typeof TONES; children: ReactNode }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>
);
export const LevelBadge = ({ level }: { level: Level }) => <Badge tone={(['grey', 'blue', 'amber', 'red'] as const)[level]}>{LEVEL_NAMES[level]}</Badge>;

export const Button = ({ variant = 'primary', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) => (
  <button type="button" {...p} className={`rounded-lg px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
    variant === 'primary' ? 'bg-indigo-600 text-white hover:bg-indigo-700' : variant === 'danger' ? 'border border-rose-300 text-rose-700 hover:bg-rose-50' : 'border border-slate-300 bg-white hover:bg-slate-50'} ${className}`} />
);

export const input = 'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm';
export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm"><span className="mb-1 block text-slate-600">{label}</span>{children}</label>;

export const Bar = ({ label, value, max, note, tone = 'bg-indigo-500' }: { label: string; value: number; max: number; note: string; tone?: string }) => (
  <div className="mb-2">
    <div className="flex justify-between gap-2 text-sm"><span>{label}</span><span className="text-slate-500">{note}</span></div>
    <div className="mt-1 h-2 rounded bg-slate-100" role="img" aria-label={`${label}: ${note}`}><div className={`h-2 rounded ${tone}`} style={{ width: `${Math.min(100, max ? (value / max) * 100 : 0)}%` }} /></div>
  </div>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
export const Scroll = ({ children }: { children: ReactNode }) => <div className="overflow-x-auto">{children}</div>;
export const Code = ({ children }: { children: string }) => <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs whitespace-pre-wrap break-all text-slate-100">{children}</pre>;
export const pretty = (s: string | null) => { if (s === null) return '(no body)'; try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
