// Behind the lock button: the technical evidence, for curious users, demonstrations and review.
import { useMemo, useState } from 'react';
import { useStore, evaluate, setPolicy } from '../app/store.ts';
import { OPERATIONS, buildClassifier, categorize, isSensitiveCategory } from '../finance/model.ts';
import { live } from '../finance/analytics.ts';
import { Level, LEVEL_NAMES } from '../privacy-engine/index.ts';
import { HealthExample } from './HealthExample.tsx';
import { Badge, Card, Code, Empty, LevelBadge, Scroll, Stat, input, pretty, when } from './common.tsx';

export function Hood() {
  const s = useStore();
  const txs = useMemo(() => live(s.transactions), [s.transactions]);
  const classifier = buildClassifier(s.categories);
  const count = (k: string) => s.ledger.filter(l => l.kind === k).length;
  const found = s.categories.filter(c => !c.deleted && isSensitiveCategory(c) && txs.some(t => t.category === c.id));
  const analyses = s.transmissions.filter(t => t.path === '/api/analyze');
  const lastBuilt = s.insights[0]?.built;
  const [filter, setFilter] = useState('all');
  const [sample, setSample] = useState('Cigarette purchase');
  const entries = s.ledger.filter(l => filter === 'all' || (filter === 'blocked' ? l.kind === 'blocked' || l.kind === 'denied' : l.kind === filter));
  const classes = classifier.classify({ id: '', date: '', description: sample, amount: 1, type: 'expense', category: categorize(sample, s.categories), updatedAt: 0 });
  const advice = evaluate(OPERATIONS.advice, true);

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">How the app works internally, built from this browser's real events.</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Records on this device" value={txs.length} />
        <Stat label="Local computations" value={count('local')} />
        <Stat label="Remote computations" value={count('remote')} />
        <Stat label="Data-sharing requests" value={count('share-request')} />
        <Stat label="Blocked or denied" value={count('blocked') + count('denied')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Traditional architecture">
          <ul className="list-disc pl-5 text-sm"><li>Every raw transaction is sent to the server.</li><li>The server does the processing.</li><li>The server can read individual records.</li></ul>
          <p className="mt-2 text-sm">For your data it would upload <b>{new TextEncoder().encode(JSON.stringify(txs)).length.toLocaleString()} bytes</b> of readable records. This is an illustration; it is never sent.</p>
        </Card>
        <Card title="DataShadow architecture" className="border-indigo-300">
          <ul className="list-disc pl-5 text-sm"><li>Records stay local; patterns are found on the device.</li><li>Only approved, transformed information is sent for analysis.</li><li>Backups are ciphertext; results return to the device.</li></ul>
          <p className="mt-2 text-sm">Actually sent for analysis so far: <b>{analyses.reduce((a, t) => a + t.bytes, 0).toLocaleString()} bytes</b> in {analyses.length} request(s).</p>
        </Card>
      </div>

      <Card title="Classification">
        <input className={`${input} max-w-sm`} aria-label="Sample description" value={sample} onChange={e => setSample(e.target.value)} />
        <div className="mt-2 flex flex-wrap gap-3 text-sm">{classes.map(c => <span key={c.id} className="flex items-center gap-1" title={c.why}>{c.label} <LevelBadge level={c.level} /></span>)}</div>
        <p className="mt-2 text-sm">Sensitive categories found in your records: {found.length ? found.map(c => c.name).join(', ') : 'none'}</p>
        <details className="mt-2 text-sm"><summary className="cursor-pointer">All data classes</summary>{classifier.all().map(c => <div key={c.id} className="flex flex-wrap items-center gap-2 py-0.5"><LevelBadge level={c.level} />{c.label} <span className="text-slate-500">{c.why}</span></div>)}</details>
      </Card>

      <Card title="Decision engine">
        <p className="text-sm">Server recommendations right now: <b>{advice.target}</b>. {advice.reason}</p>
        <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">{advice.trace.map(t => <div key={t.question}><dt className="text-slate-500">{t.question}</dt><dd>{t.answer}</dd></div>)}</dl>
        <label className="my-3 block max-w-xs text-sm">Highest level that may be transmitted
          <select className={input} value={s.policy.maxRemoteLevel} onChange={e => void setPolicy({ ...s.policy, maxRemoteLevel: Number(e.target.value) as Level })}>{LEVEL_NAMES.slice(0, 3).map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
        </label>
        <Scroll><table className="w-full text-sm"><thead className="text-left text-slate-500"><tr><th>Operation</th><th>Input</th><th>Payload if sent</th><th>Runs</th><th>Why</th></tr></thead>
          <tbody>{Object.values(OPERATIONS).map(op => {
            const d = evaluate(op, !!op.remote);
            return <tr key={op.id} className="border-t border-slate-100"><td className="py-1.5 pr-2">{op.label}</td><td><LevelBadge level={d.inputLevel} /></td><td>{op.remote ? <LevelBadge level={d.payloadLevel} /> : '—'}</td><td className="px-2"><Badge tone={d.target === 'local' ? 'green' : d.target === 'blocked' ? 'red' : 'blue'}>{d.target}{d.needsApproval ? ' · asks' : ''}</Badge></td><td className="text-slate-600">{d.reason}</td></tr>;
          })}</tbody></table></Scroll>
      </Card>

      <Card title="Decision log" aside={<select className={`${input} max-w-48`} aria-label="Filter decisions" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All</option><option value="local">Local</option><option value="remote">Remote</option><option value="queued">Queued</option><option value="blocked">Blocked or denied</option><option value="share-request">Sharing requests</option></select>}>
        <div className="max-h-72 overflow-auto" data-testid="decision-log">
          {entries.length ? entries.slice(0, 100).map(l => (
            <div key={l.id} className="flex flex-wrap gap-2 border-b border-slate-100 py-1.5 text-sm last:border-0">
              <span className="text-slate-500">{when(l.at)}</span>
              <Badge tone={l.kind === 'local' ? 'green' : l.kind === 'remote' ? 'blue' : l.kind === 'blocked' || l.kind === 'denied' ? 'red' : 'amber'}>{l.kind}</Badge>
              <b>{l.operation}</b><span className="text-slate-600">{l.detail}</span>
            </div>
          )) : <Empty>No entries.</Empty>}
        </div>
        {entries.length > 100 && <p className="mt-2 text-xs text-slate-500">Showing the newest 100 of {entries.length}.</p>}
      </Card>

      <Card title="Data Transmission Inspector" aside={<span className="text-xs text-slate-500">Recorded by the single network gateway, before sending</span>}>
        {s.transmissions.length ? s.transmissions.slice(0, 50).map(t => (
          <details key={t.id} className="border-b border-slate-100 py-2 text-sm last:border-0" data-testid="transmission">
            <summary className="cursor-pointer">{when(t.at)} · <b>{t.purpose}</b> · {t.method} {t.path} · {t.bytes} bytes · <Badge tone={typeof t.status === 'number' && t.status < 300 ? 'green' : 'amber'}>{String(t.status)}</Badge></summary>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              {([['Original data category', t.dataCategory], ['Local transformation', t.transformation], ['Why remote', t.reason], ['Consent', t.consent]] as const).map(([k, v]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd>{v}</dd></div>)}
            </dl>
            <p className="mt-2 text-slate-500">Exact payload{t.withheld.length > 0 && ` (${t.withheld.join(', ')} hidden in this log only)`}</p><Code>{pretty(t.body)}</Code>
            <p className="mt-2 text-slate-500">Server response</p><Code>{t.response === null ? '(none)' : pretty(t.response)}</Code>
          </details>
        )) : <Empty>Nothing has been transmitted from this device.</Empty>}
        <p className="mt-2 text-xs text-slate-500">Not listed: loading the app's own files and the status check at /api/health, neither of which carries user data. You can confirm this in your browser's Network tab.</p>
      </Card>

      <HealthExample />

      <Card title="Encryption, sync and exclusions">
        <ul className="list-disc pl-5 text-sm">
          <li>Vault key: {s.vaultKey ? 'loaded (non-extractable, AES-256-GCM, derived with HKDF)' : 'not set'}</li>
          <li>Backup version: {s.syncVersion || 'none'}{s.lastSync ? `, last sync ${when(s.lastSync)}` : ''}</li>
          <li>Pending sync: {s.pendingSync ? 'yes' : 'no'}; queued analyses: {s.insights.filter(i => i.status === 'queued').length}</li>
          <li>Records on this device are not encrypted at rest by this app.</li>
        </ul>
        <p className="mt-3 text-sm font-medium">Excluded from the latest analysis request</p>
        {lastBuilt ? <ul className="list-disc pl-5 text-sm">{lastBuilt.excluded.map(x => <li key={x}>{x}</li>)}</ul> : <p className="text-sm text-slate-500">No request prepared yet.</p>}
      </Card>
    </div>
  );
}
