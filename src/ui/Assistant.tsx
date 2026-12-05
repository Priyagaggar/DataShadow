import { useEffect, useMemo, useState } from 'react';
import { useStore, approveInsight, denyInsight, adviseLocally, setAdvicePermission, retryInsight, cancelInsight, evaluate, log, perform, record, type Insight } from '../app/store.ts';
import { OPERATIONS, engineText } from '../finance/model.ts';
import { answerLocally, type LocalAnswer } from '../finance/assistant.ts';
import { TASKS, TASK_LABELS, buildPacket, rulesAdvice, type Built, type Task } from '../finance/insight.ts';
import { categoryName, live } from '../finance/analytics.ts';
import { Badge, Button, Card, Code, Empty, input, money, when } from './common.tsx';

export function Assistant() {
  const s = useStore();
  const txs = useMemo(() => live(s.transactions), [s.transactions]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<LocalAnswer | null>(null);
  const [task, setTask] = useState<Task>('savings');
  const [review, setReview] = useState<Built | null>(null);

  // A pending question must always match the current settings.
  useEffect(() => setReview(null), [s.share, s.policy, s.transactions, s.askEveryTime, task]);

  const ask = (q: string) => {
    if (!q.trim()) return;
    setQuestion(q); setAnswer(perform(OPERATIONS.ask, () => answerLocally(q, txs, s.categories), 'Answered a question'));
  };

  const localAdvice = (b: Built) => perform(OPERATIONS.advice, () => rulesAdvice(b.packet), 'Analysis on this device');
  const send = (b: Built) => approveInsight(b, new TextEncoder().encode(JSON.stringify(txs)).length);

  /** Permission already given: just do it. Otherwise ask first. */
  function getAdvice() {
    const built = perform(OPERATIONS.prepare, () => buildPacket(txs, s.categories, task, s.share, s.policy.blockedClasses), 'Built an insight packet');
    if (built.withheldCategories.length) void log('blocked', OPERATIONS.advice.label, `Withheld by your policy: ${built.withheldCategories.join(', ')}`);
    if (!built.packet.items.length) return alert('There is nothing your settings allow to be shared.');
    const decision = evaluate(OPERATIONS.advice, true);
    if (decision.target === 'blocked') {
      void record(decision, 'Analysis request not allowed');
      void adviseLocally(built, localAdvice(built));
    } else if (!s.askEveryTime && s.advicePermission === 'declined') void adviseLocally(built, localAdvice(built));
    else if (!decision.needsApproval) void send(built);
    else setReview(built);
  }

  const allow = (b: Built) => {
    setReview(null);
    void (async () => {
      if (!s.askEveryTime) await setAdvicePermission('allowed');
      await send(b);
    })();
  };
  const notNow = (b: Built) => {
    setReview(null);
    void (async () => {
      if (!s.askEveryTime) await setAdvicePermission('declined');
      await denyInsight(b, localAdvice(b));
    })();
  };

  if (!txs.length) return <Empty>Add transactions first.</Empty>;

  return (
    <div className="space-y-4">
      <Card title="Ask a question">
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); ask(question); }}>
          <input className={input} aria-label="Question" placeholder="Where am I spending the most?" value={question} onChange={e => setQuestion(e.target.value)} />
          <Button type="submit">Ask</Button>
        </form>
        <div className="mt-2 flex flex-wrap gap-2">
          {['Where am I spending the most?', 'Which expenses are increasing?', 'Which recurring habits should I reconsider?', 'Where can I save money?', 'What is my monthly savings potential?', 'Identify unusual spending', 'Suggest a monthly budget']
            .map(q => <button key={q} className="rounded-full border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-50" onClick={() => ask(q)}>{q}</button>)}
        </div>
        {answer && <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm" data-testid="local-answer">
          {answer.lines.map((l, i) => <p key={i}>{l}</p>)}
          {answer.remoteTask && <button className="mt-2 text-indigo-700 underline" onClick={() => { setTask(answer.remoteTask!); document.getElementById('advice')?.scrollIntoView(); }}>Get advice on this</button>}
        </div>}
      </Card>

      <div id="advice">
        <Card title="Get advice">
          <div className="flex flex-wrap gap-2">
            <select className={`${input} max-w-sm`} aria-label="Analysis task" value={task} onChange={e => setTask(e.target.value as Task)}>{TASKS.map(t => <option key={t} value={t}>{TASK_LABELS[t]}</option>)}</select>
            <Button onClick={getAdvice}>Get advice</Button>
          </div>

          {review && <div className="mt-4 rounded-xl border-2 border-indigo-300 p-3 text-sm" role="dialog" aria-label="Permission">
            <p>To give you advice, we send rounded spending totals by category{review.packet.monthlyIncome !== null && ' and your rounded income'} to our server{s.engine === 'claude' && ', which passes them to an AI provider (Anthropic)'}. Your transactions stay on your device.</p>
            {!s.askEveryTime && <p className="mt-1 text-slate-500">We ask once. You can change this in Settings.</p>}
            <details className="mt-2"><summary className="cursor-pointer text-indigo-700">See details</summary>
              <ul className="mt-2 list-disc pl-5" data-testid="summary">
                {review.packet.items.map(i => <li key={i.ref}>{categoryName(s.categories, review.refs[i.ref].category)}: about {money(i.monthlyAverage)} a month{i.cadence && `, ${i.cadence}`}{i.changePct !== null && `, latest month ${i.changePct > 0 ? '+' : ''}${i.changePct}%`}</li>)}
                {review.withheldCategories.map(n => <li key={n}>Not sent: everything about {n}</li>)}
              </ul>
              <p className="mt-2 text-xs text-slate-500">This is reduced, not anonymous. {engineText(s.engine).readers} Your IP address is also visible to the server.</p>
              <div className="mt-2" data-testid="packet-preview"><Code>{JSON.stringify(review.packet, null, 2)}</Code></div>
            </details>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => allow(review)}>Allow</Button>
              <Button variant="ghost" onClick={() => notNow(review)}>Not now</Button>
            </div>
          </div>}
        </Card>
      </div>

      {/* The newest advice and anything still needing attention stay open; the rest is folded. */}
      {s.insights.filter((i, n) => n === 0 || i.status === 'queued' || i.status === 'failed').map(i => <InsightCard key={i.id} insight={i} />)}
      {s.insights.some((i, n) => n > 0 && i.status !== 'queued' && i.status !== 'failed') && <details>
        <summary className="cursor-pointer text-sm text-indigo-700">Earlier advice</summary>
        <div className="mt-3 space-y-4">{s.insights.filter((i, n) => n > 0 && i.status !== 'queued' && i.status !== 'failed').map(i => <InsightCard key={i.id} insight={i} />)}</div>
      </details>}
    </div>
  );
}

function InsightCard({ insight: i }: { insight: Insight }) {
  const s = useStore();
  return (
    <Card title={TASK_LABELS[i.built.packet.task]} aside={<span className="text-xs text-slate-500">{when(i.at)}</span>}>
      <div data-testid="insight">
        {i.source && <p className="mb-2"><Badge tone={i.source.engine === 'claude' ? 'blue' : 'grey'}>{i.source.engine === 'claude' ? 'AI advice' : i.source.engine === 'rules' ? 'Rule-based advice, no AI' : 'Worked out on your device, no AI'}</Badge></p>}
        {i.error && <p className="text-sm text-rose-700">{i.error}</p>}
        {i.status === 'queued' && <p className="text-sm">Waiting for a connection. <button className="text-indigo-700 underline" onClick={() => void retryInsight(i)}>Retry now</button> · <button className="text-rose-700 underline" onClick={() => void cancelInsight(i)}>Cancel</button></p>}
        {i.status === 'failed' && <Button variant="ghost" onClick={() => void retryInsight(i)}>Retry</Button>}
        {i.advice && <>
          <p className="text-sm">{i.advice.summary}</p>
          {i.advice.recommendations.map((r, n) => {
            // Reconstruction: the ref maps back to records that only this device holds.
            const ref = i.built.refs[r.ref];
            const records = ref ? s.transactions.filter(t => !t.deleted && ref.transactionIds.includes(t.id)).sort((a, b) => b.date.localeCompare(a.date)) : [];
            return (
              <div key={n} className="mt-3 rounded-xl border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2"><b>{!ref ? r.title : i.source?.engine === 'claude' ? `${r.title} · ${categoryName(s.categories, ref.category)}` : `Review ${categoryName(s.categories, ref.category)} spending`}</b><span className="text-emerald-700">save up to {money(r.monthlySaving)}/month</span></div>
                <p className="mt-1">{r.detail}</p>
                {ref && <details className="mt-2"><summary className="cursor-pointer text-indigo-700">Show {records.length} related transaction(s)</summary>
                  {records.slice(0, 20).map(t => <div key={t.id} className="flex justify-between border-b border-slate-100 py-1"><span>{t.date} · {t.description}</span><span>{money(t.amount)}</span></div>)}
                </details>}
              </div>
            );
          })}
          <Receipt insight={i} />
        </>}
      </div>
    </Card>
  );
}

/** A plain record of what one piece of advice cost in data. */
function Receipt({ insight: i }: { insight: Insight }) {
  const sent = !!i.sentAt;
  const bytes = new TextEncoder().encode(JSON.stringify(i.built.packet)).length;
  return (
    <details className="mt-3 text-sm" data-testid="receipt">
      <summary className="cursor-pointer text-indigo-700">View privacy receipt</summary>
      <div className="mt-2 rounded-lg border border-dashed border-slate-300 p-3">
        {sent ? <>
          <p><b>Sent</b> on {when(i.sentAt!)}: rounded totals for {i.built.packet.items.length} categor{i.built.packet.items.length === 1 ? 'y' : 'ies'}, {bytes.toLocaleString()} bytes.</p>
          {i.rawBytes && <p className="text-slate-600">Your records at that time were {i.rawBytes.toLocaleString()} bytes. They were not sent for this advice.</p>}
          <p className="mt-1"><b>Held back</b></p>
          <ul className="list-disc pl-5">{i.built.excluded.map(x => <li key={x}>{x}</li>)}</ul>
        </> : <p><b>Sent: nothing.</b> This advice was worked out on your device.</p>}
      </div>
    </details>
  );
}
