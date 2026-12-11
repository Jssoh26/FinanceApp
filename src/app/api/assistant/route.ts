/**
 * Optional AI answers for "Ask Hazel". Off unless the server is configured with
 * STASHIT_AI_ASSISTANT=on and an Anthropic credential (ANTHROPIC_API_KEY). The browser sends
 * an aggregate summary only — monthly totals by category and goal progress — never transactions,
 * merchants, statements or account details. Nothing is logged or stored here.
 */
import Anthropic from '@anthropic-ai/sdk';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MODEL = 'claude-opus-5-5';
const MAX_QUESTION = 500;
const MAX_SUMMARY_BYTES = 16_000;
const PER_USER_PER_HOUR = 20;

function enabled(): boolean {
  return process.env.STASHIT_AI_ASSISTANT === 'on' && !!process.env.ANTHROPIC_API_KEY;
}

// Small in-memory limiter: enough to stop accidental loops on a single server instance.
const hits = new Map<string, number[]>();
function limited(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= PER_USER_PER_HOUR) {
    hits.set(userId, recent);
    return true;
  }
  recent.push(now);
  hits.set(userId, recent);
  return false;
}

const SYSTEM = `You are Hazel, the friendly money assistant inside StashIt, a personal budgeting app.
You receive a JSON summary of one user's own records: monthly totals (spending, income, savings, debt repayments) and spending by category for recent months, plus their savings goals. Amounts are in the stated currency.
Answer the user's question in at most 120 words of plain text (short bullet points are fine).
Rules:
- Use only figures that are in the summary or that you can calculate directly from it, and say which months they cover. If the summary doesn't contain what's needed, say what is missing instead of guessing.
- Never invent transactions, merchants, balances or rates.
- Label any projection as an estimate.
- Do not give investment, tax, legal or credit advice, and do not recommend specific financial products. General budgeting and saving habits are fine.
- Be encouraging and non-judgemental.`;

/** Shape check: plain JSON of numbers, short strings, arrays and objects; nothing else. */
function plainJson(v: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return true;
  if (typeof v === 'string') return v.length <= 120;
  if (Array.isArray(v)) return v.length <= 60 && v.every((x) => plainJson(x, depth + 1));
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>);
    return entries.length <= 80 && entries.every(([k, x]) => k.length <= 60 && plainJson(x, depth + 1));
  }
  return false;
}

export async function GET() {
  return NextResponse.json({ enabled: enabled() });
}

export async function POST(req: Request) {
  if (!enabled()) return NextResponse.json({ error: 'AI answers are not set up on this server.' }, { status: 404 });

  const sb = await supabaseServer();
  const { data } = sb ? await sb.auth.getUser() : { data: { user: null } };
  const user = data.user;
  if (!user) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!user.email_confirmed_at) return NextResponse.json({ error: 'Verify your email first.' }, { status: 403 });
  if (limited(user.id)) return NextResponse.json({ error: 'You have asked a lot of questions this hour. Try again later.' }, { status: 429 });

  const raw = await req.text();
  if (raw.length > MAX_SUMMARY_BYTES + MAX_QUESTION + 200) return NextResponse.json({ error: 'Request too large.' }, { status: 413 });
  let body: { question?: unknown; summary?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > MAX_QUESTION) return NextResponse.json({ error: 'Ask a question of up to 500 characters.' }, { status: 400 });
  if (!plainJson(body.summary) || JSON.stringify(body.summary).length > MAX_SUMMARY_BYTES) return NextResponse.json({ error: 'Invalid summary.' }, { status: 400 });

  const client = new Anthropic();
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // Server-side fallback: if the model declines, the API retries on a suitable model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: `Summary of my records (aggregates only):\n${JSON.stringify(body.summary)}\n\nMy question: ${question}`,
        },
      ],
    });
    if (response.stop_reason === 'refusal') {
      return NextResponse.json({ error: "Hazel can't help with that one. Try rephrasing the question about your spending, saving or goals." }, { status: 422 });
    }
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    if (!text) return NextResponse.json({ error: 'No answer came back. Try again.' }, { status: 502 });
    return NextResponse.json({ answer: text, truncated: response.stop_reason === 'max_tokens' });
  } catch (error) {
    // Never log the question or the summary.
    if (error instanceof Anthropic.RateLimitError) return NextResponse.json({ error: 'The AI service is busy. Try again in a minute.' }, { status: 503 });
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error('assistant: AI credential rejected');
      return NextResponse.json({ error: 'AI answers are misconfigured on this server.' }, { status: 503 });
    }
    if (error instanceof Anthropic.BadRequestError) {
      console.error('assistant: request rejected by the AI service', error.status);
      return NextResponse.json({ error: 'The AI service rejected the request.' }, { status: 502 });
    }
    if (error instanceof Anthropic.APIError) {
      console.error('assistant: AI service error', error.status);
      return NextResponse.json({ error: 'The AI service had a problem. Try again later.' }, { status: 502 });
    }
    console.error('assistant: unexpected failure');
    return NextResponse.json({ error: 'Something went wrong.' }, { status: 500 });
  }
}
