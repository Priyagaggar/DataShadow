// Everyday settings in plain language. Technical evidence lives in Hood.tsx.
import { useMemo, useState } from 'react';
import { useStore, setPolicy, setShare, setAdvicePermission, setAskEveryTime, previewStats, sendStats, fetchAverages, wipeDevice, STAT_CATEGORIES } from '../app/store.ts';
import { OPERATIONS, isSensitiveCategory } from '../finance/model.ts';
import { live, categoryName } from '../finance/analytics.ts';
import { Backup } from './Backup.tsx';
import { Button, Card, input } from './common.tsx';

export function Settings() {
  const s = useStore();
  const txs = useMemo(() => live(s.transactions), [s.transactions]);
  const [stats, setStats] = useState<ReturnType<typeof previewStats> | null>(null);
  const [statMsg, setStatMsg] = useState('');
  const [averages, setAverages] = useState<Awaited<ReturnType<typeof fetchAverages>> | null>(null);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const backupOn = s.policy.standingConsents.includes(OPERATIONS.backup.id);

  return (
    <div className="space-y-4">
      <Backup />

      <Card title="Privacy choices">
        <label className="mb-3 block max-w-xs text-sm">Advice from our server
          <select className={input} value={s.advicePermission} onChange={e => void setAdvicePermission(e.target.value as typeof s.advicePermission)}>
            <option value="unasked">Ask me next time</option><option value="allowed">Allowed</option><option value="declined">Not allowed</option>
          </select>
        </label>
        <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={s.askEveryTime} onChange={e => void setAskEveryTime(e.target.checked)} />Ask me every time instead</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.policy.allowRemote} onChange={e => void setPolicy({ ...s.policy, allowRemote: e.target.checked })} />Allow this app to send anything to the server</label>
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={backupOn} onChange={() => void setPolicy({ ...s.policy, standingConsents: toggle(s.policy.standingConsents, OPERATIONS.backup.id) })} />Keep my locked backup up to date</label>
        <label className="mt-3 block max-w-xs text-sm">When asking for advice, round amounts to
          <select className={input} value={s.share.roundTo} onChange={e => void setShare({ ...s.share, roundTo: Number(e.target.value) })}>{[10, 100, 500, 1000].map(n => <option key={n} value={n}>₹{n}</option>)}</select>
        </label>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={s.share.includeIncome} onChange={e => void setShare({ ...s.share, includeIncome: e.target.checked })} />Include my rounded income</label>
        <p className="mt-3 text-sm font-medium">Private categories that may be included (totals only)</p>
        {s.categories.filter(c => !c.deleted && isSensitiveCategory(c)).map(c => (
          <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.share.shareSensitive.includes(c.id)} onChange={() => void setShare({ ...s.share, shareSensitive: toggle(s.share.shareSensitive, c.id) })} />{c.name}</label>
        ))}
        <p className="mt-2 text-xs text-slate-500">Changes apply straight away, including to waiting requests. They cannot take back what was already sent.</p>
      </Card>

      <Card title="Community averages (optional)">
        <p className="text-sm text-slate-600">You can add your monthly figures to a group average. Random noise is mixed in on this device first, so the numbers you send will look quite different from the real ones. Once a month.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="ghost" disabled={!txs.length} onClick={() => { setStats(previewStats()); setStatMsg(''); }}>See what I would send</Button>
          <Button variant="ghost" disabled={!s.online} onClick={() => fetchAverages().then(a => { setAverages(a); setStatMsg(''); }, e => setStatMsg((e as Error).message))}>Show community averages</Button>
        </div>
        {stats?.month && <div className="mt-2 text-sm">
          {STAT_CATEGORIES.map((c, i) => <div key={c}>{categoryName(s.categories, c)}: <b>{stats.noisy[i]}</b></div>)}
          <Button className="mt-2" onClick={() => sendStats(stats.month!, stats.noisy).then(() => setStatMsg('Sent.'), e => setStatMsg((e as Error).message)).finally(() => setStats(null))}>Approve and send</Button>
        </div>}
        {averages && <div className="mt-2 text-sm" data-testid="averages">
          {averages.categories.length ? averages.categories.map(c => <div key={c.category}>{categoryName(s.categories, c.category)}: about ₹{c.mean.toLocaleString('en-IN')} a month ({c.reports} reports)</div>)
            : <p>Not enough reports yet. Averages appear only after {averages.minimumReports}.</p>}
        </div>}
        {statMsg && <p className="mt-2 text-sm" role="status">{statMsg}</p>}
      </Card>

      <Card title="Erase this device">
        <p className="mb-2 text-sm">Removes all records, keys and history from this browser. A backup on the server is not affected.</p>
        <Button variant="danger" onClick={() => confirm('Erase all local data in this browser?') && void wipeDevice()}>Erase local data</Button>
      </Card>
    </div>
  );
}
