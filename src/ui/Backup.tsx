import { useState, type FormEvent } from 'react';
import type { Transaction } from '../finance/model.ts';
import { useStore, signIn, signOut, enableBackup, sync, resolveConflict } from '../app/store.ts';
import { generateRecoveryKey } from '../privacy-engine/index.ts';
import { Badge, Button, Card, Code, Field, input, money, when } from './common.tsx';

const describe = (r: object) => 'amount' in r ? `${(r as Transaction).date} · ${(r as Transaction).description || '(deleted)'} · ${money((r as Transaction).amount)}` : `Category ${(r as { name: string }).name}`;

export function Backup() {
  const s = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [key, setKey] = useState('');
  const [generated, setGenerated] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const download = () => {
    const url = URL.createObjectURL(new Blob([`DataShadow recovery key\n\n${key}\n\nAnyone with this key and your account can read your backup. Keep it private.\nIf you lose it, the backup cannot be recovered.\n`], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: 'data-shadow-recovery-key.txt' }).click();
    URL.revokeObjectURL(url);
  };
  const downloadButton = <Button variant="ghost" onClick={download}>Download key as a file</Button>;

  const run = (f: () => Promise<unknown>) => async (e?: FormEvent) => {
    e?.preventDefault(); setError(''); setBusy(true);
    try { await f(); } catch (x) { setError(x instanceof TypeError ? 'Server unreachable.' : (x as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Card title="1. Account">
        {s.session ? <div className="flex flex-wrap items-center gap-3 text-sm">Signed in as <b>{s.session.email}</b><Button variant="ghost" onClick={() => void run(signOut)()}>Sign out</Button></div>
          : <form className="grid items-end gap-3 sm:grid-cols-4" onSubmit={run(() => signIn(email, password, false))}>
            <Field label="Email"><input className={input} type="email" value={email} onChange={e => setEmail(e.target.value)} required /></Field>
            <Field label="Password (8+ characters)"><input className={input} type="password" minLength={8} value={password} onChange={e => setPassword(e.target.value)} required /></Field>
            <Button type="submit" disabled={busy || !s.online}>Sign in</Button>
            <Button variant="ghost" disabled={busy || !s.online} onClick={() => void run(() => signIn(email, password, true))()}>Create account</Button>
          </form>}
        <p className="mt-2 text-xs text-slate-500">Your password gets you into your account. It cannot unlock your backup; only the recovery key can.</p>
      </Card>

      {s.session && <Card title="2. Recovery key (unlocks your backup)">
        {s.vaultKey ? <div className="space-y-2 text-sm">
          <p><Badge tone="green">Backup is locked and on</Badge> {s.lastSync ? `Last backed up ${when(s.lastSync)}` : 'Not backed up yet'} {s.pendingSync && <Badge tone="amber">changes pending</Badge>}</p>
          {key && generated && <><p className="font-medium text-rose-700">Write this down now. It is shown only until you leave this page.</p><Code>{key}</Code>{downloadButton}</>}
          <Button disabled={busy || s.syncing || !s.online} onClick={() => void run(sync)()}>{s.syncing ? 'Syncing…' : 'Sync now'}</Button>
          {s.syncError && <p className="text-rose-700">{s.syncError}</p>}
        </div> : <form className="space-y-3" onSubmit={run(() => enableBackup(key))}>
          <p className="text-sm">New here: generate a key. Restoring on another device: paste the key you saved. <b>If you lose it, the backup cannot be recovered by anyone, including the server operator.</b></p>
          <div className="flex flex-wrap gap-2">
            <input className={`${input} grow font-mono`} aria-label="Recovery key" placeholder="64 hex characters" autoComplete="off" spellCheck={false} value={key} onChange={e => { setKey(e.target.value); setGenerated(false); }} required />
            <Button variant="ghost" onClick={() => { setKey(generateRecoveryKey()); setGenerated(true); setSaved(false); }}>Generate new key</Button>
          </div>
          {generated && <div>{downloadButton}</div>}
          {generated && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} />I have saved this key somewhere safe</label>}
          <Button type="submit" disabled={busy || !s.online || (generated && !saved)}>Enable encrypted backup / restore</Button>
        </form>}
      </Card>}
      {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}

      {s.conflicts.length > 0 && <Card title={`Sync conflicts (${s.conflicts.length})`}>
        <p className="mb-2 text-sm text-slate-600">Edited on two devices. The newer edit was kept; you can switch.</p>
        {s.conflicts.map((c, i) => <div key={i} className="border-t border-slate-100 py-2 text-sm">
          <p>Kept: {describe(c.kept)}</p><p>Other: {describe(c.discarded)}</p>
          <div className="mt-1 flex gap-2"><Button variant="ghost" onClick={() => void resolveConflict(c, false)}>Keep current</Button><Button variant="ghost" onClick={() => void resolveConflict(c, true)}>Use other</Button></div>
        </div>)}
      </Card>}

      <p className="text-xs text-slate-500">Locking the backup does not protect against malware or someone using your unlocked device.</p>
    </div>
  );
}
