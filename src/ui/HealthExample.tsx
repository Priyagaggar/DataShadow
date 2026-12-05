import { useState } from 'react';
import { useStore } from '../app/store.ts';
import { decideCare, healthClassifier, transformVisit } from '../health-example/adapter.ts';
import { Card, Code, Field, LevelBadge, input } from './common.tsx';

export function HealthExample() {
  const s = useStore();
  const [v, setV] = useState({ name: 'Test Patient', age: 43, diagnosis: 'Type 2 diabetes', notes: 'Fictitious note' });
  const decision = decideCare(s.online, s.policy);
  return (
    <Card title="Same engine, another app: health records">
      <p className="mb-2 text-sm text-slate-600">Fictitious example. It shows classification, decision and transformation; nothing here is sent or saved.</p>
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="Name"><input className={input} value={v.name} onChange={e => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Age"><input className={input} type="number" value={v.age} onChange={e => setV({ ...v, age: Number(e.target.value) })} /></Field>
        <Field label="Diagnosis"><input className={input} value={v.diagnosis} onChange={e => setV({ ...v, diagnosis: e.target.value })} /></Field>
        <Field label="Notes"><input className={input} value={v.notes} onChange={e => setV({ ...v, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">{healthClassifier().classify(v).map(c => <span key={c.id} className="flex items-center gap-1">{c.label} <LevelBadge level={c.level} /></span>)}</div>
      <p className="mt-2 text-sm">Decision: <b>{decision.target}{decision.needsApproval && ', asks first'}</b>. {decision.reason}</p>
      <p className="mt-2 text-sm text-slate-500">All that would be sent</p>
      <div data-testid="health-packet"><Code>{JSON.stringify(transformVisit(v), null, 2)}</Code></div>
    </Card>
  );
}
