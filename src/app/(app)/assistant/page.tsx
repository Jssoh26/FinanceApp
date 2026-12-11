'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useAssistantContext } from '@/components/hooks';
import { useFinance } from '@/components/FinanceProvider';
import { Alert, PageHead, Toggle } from '@/components/ui';
import { Mascot } from '@/components/brand';
import { Icon } from '@/components/Icon';
import { answer, SUGGESTED_QUESTIONS, summaryForModel, type AssistantAnswer } from '@/lib/assistant';

type Message =
  | { id: number; from: 'you'; text: string }
  | { id: number; from: 'hazel'; answer: AssistantAnswer }
  | { id: number; from: 'claude'; text: string; truncated?: boolean }
  | { id: number; from: 'error'; text: string };

let nextId = 1;

export default function AssistantPage() {
  const { data } = useFinance();
  const ctx = useAssistantContext();
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [useAi, setUseAi] = useState(false);
  const [pending, setPending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const summary = useMemo(() => summaryForModel(ctx), [ctx]);

  useEffect(() => {
    let live = true;
    fetch('/api/assistant', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((j: { enabled?: boolean }) => live && setAiAvailable(!!j.enabled))
      .catch(() => live && setAiAvailable(false));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [messages, pending]);

  async function ask(q: string) {
    const text = q.trim();
    if (!text || pending) return;
    setQuestion('');
    const local = answer(text, ctx);
    setMessages((m) => [...m, { id: nextId++, from: 'you', text }, { id: nextId++, from: 'hazel', answer: local }]);
    if (!(aiAvailable && useAi)) return;
    setPending(true);
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: text.slice(0, 500), summary }),
      });
      const j = (await res.json().catch(() => ({}))) as { answer?: string; truncated?: boolean; error?: string };
      setMessages((m) => [...m, res.ok && j.answer ? { id: nextId++, from: 'claude', text: j.answer, truncated: j.truncated } : { id: nextId++, from: 'error', text: j.error ?? 'The AI answer could not be fetched.' }]);
    } catch {
      setMessages((m) => [...m, { id: nextId++, from: 'error', text: 'Network error: the AI answer could not be fetched.' }]);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <PageHead title="Ask Hazel" subtitle="Questions about your own spending, saving and goals, answered from your records." />
      <div className="main-aside">
        <section className="card stack" aria-label="Conversation">
          {messages.length === 0 && (
            <div className="row nowrap" style={{ gap: 14, alignItems: 'flex-start' }}>
              {data.profile.mascot_enabled && <Mascot size={64} mood="wave" />}
              <div className="stack-sm" style={{ minWidth: 0 }}>
                <p style={{ margin: 0 }}>
                  Hi! I&apos;m Hazel. I work out answers from the transactions, budgets and goals you&apos;ve saved in StashIt, and I show which months and figures each answer is based on.
                </p>
                <p className="muted small" style={{ margin: 0 }}>
                  I run inside the app: nothing is sent anywhere to answer you{aiAvailable ? ' unless you turn on AI answers below' : ''}.
                </p>
              </div>
            </div>
          )}
          <div className="chat-log" aria-live="polite">
            {messages.map((m) => (
              <ChatMessage key={m.id} m={m} />
            ))}
            {pending && (
              <div className="chat-msg them muted small" role="status">
                Asking Claude…
              </div>
            )}
            <div ref={endRef} />
          </div>
          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault();
              void ask(question);
            }}
          >
            <label htmlFor="ask" className="sr-only">
              Your question
            </label>
            <input id="ask" value={question} maxLength={500} placeholder="e.g. Where did my money go this month?" onChange={(e) => setQuestion(e.target.value)} autoComplete="off" />
            <button type="submit" disabled={!question.trim() || pending} aria-label="Ask">
              <Icon name="send" size={18} />
              <span className="hide-sm">Ask</span>
            </button>
          </form>
          {messages.length > 0 && (
            <div className="row">
              <button type="button" className="ghost small" onClick={() => setMessages([])}>
                Clear conversation
              </button>
            </div>
          )}
        </section>

        <aside className="stack">
          <section className="card stack-sm" aria-labelledby="suggested">
            <h2 id="suggested" className="card-title">
              Try asking
            </h2>
            <div className="chips-wrap">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button key={q} type="button" className="secondary small" onClick={() => void ask(q)} disabled={pending}>
                  {q}
                </button>
              ))}
            </div>
          </section>

          {aiAvailable ? (
            <section className="card stack-sm" aria-labelledby="ai-answers">
              <h2 id="ai-answers" className="card-title">
                AI answers (optional)
              </h2>
              <Toggle
                checked={useAi}
                onChange={setUseAi}
                label="Also ask Claude"
                hint="Sends your question and the summary below to Anthropic's Claude to get a second, written answer. No transactions, merchants, statements or account numbers are sent."
              />
              <details>
                <summary className="small">Exactly what would be sent</summary>
                <pre className="code-preview">{JSON.stringify(summary, null, 2)}</pre>
              </details>
            </section>
          ) : (
            <section className="card stack-sm">
              <h2 className="card-title">Private by design</h2>
              <p className="small muted" style={{ margin: 0 }}>
                Hazel&apos;s answers are calculated on this device from your saved records. Optional AI answers are turned off on this server.
              </p>
            </section>
          )}

          <section className="card stack-sm">
            <h2 className="card-title">Want the full picture?</h2>
            <p className="small muted" style={{ margin: 0 }}>
              Trends, patterns and category breakdowns for any period are on the Analytics page.
            </p>
            <Link className="button secondary small" href="/analytics">
              Open Analytics
            </Link>
          </section>
        </aside>
      </div>
    </>
  );
}

function ChatMessage({ m }: { m: Message }) {
  if (m.from === 'you') return <div className="chat-msg me">{m.text}</div>;
  if (m.from === 'error')
    return (
      <div className="chat-msg them">
        <Alert kind="warn">{m.text}</Alert>
      </div>
    );
  if (m.from === 'claude')
    return (
      <div className="chat-msg them">
        <div className="chat-who small muted">Claude (AI) · based only on the summary shown</div>
        <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.text}</p>
        {m.truncated && <p className="xs muted">The answer was cut short.</p>}
        <p className="xs muted" style={{ margin: '6px 0 0' }}>
          AI answers can be wrong. Check figures against your records. Not financial, tax or legal advice.
        </p>
      </div>
    );
  const a = m.answer;
  return (
    <div className="chat-msg them">
      <div className="chat-who small muted">Hazel</div>
      <p style={{ margin: 0 }}>{a.text}</p>
      {a.bullets.length > 0 && (
        <ul className="chat-bullets">
          {a.bullets.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      )}
      <p className="xs muted" style={{ margin: '6px 0 0' }}>
        Based on: {a.basis}
      </p>
      {a.disclaimer && <p className="xs muted" style={{ margin: '2px 0 0' }}>{a.disclaimer}</p>}
    </div>
  );
}
