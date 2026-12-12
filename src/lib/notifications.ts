/**
 * In-app notifications, derived from the user's data each time it loads. Each has a stable key so
 * read/dismissed state can be stored without storing the content. Preferences filter by topic and
 * "important only" keeps the list short.
 */
import { addDays, daysBetween, monthOf } from './dates';
import { goalProgress } from './planning';
import { occurrences } from './planning';
import type { Cents } from './money';
import type { Goal, GoalContribution, NotificationPrefs, NotificationState, PendingInvitation, RecurringItem, SharedExpense, Settlement, ImportRecord } from './types';

export type NotificationTopic = 'budget' | 'bills' | 'goals' | 'partner' | 'insights' | 'imports';

export interface AppNotification {
  key: string;
  topic: NotificationTopic;
  important: boolean;
  icon: string;
  title: string;
  body: string;
  href: string;
  date: string;
  read: boolean;
}

export interface NotificationInput {
  today: string;
  userId: string;
  currencyFmt: (c: Cents, currency?: string) => string;
  categoryUsage: { id: string; name: string; spent: Cents; target: Cents | null }[]; // this month, top-level
  warnThreshold: number;
  recurring: RecurringItem[];
  goals: Goal[];
  contributions: GoalContribution[];
  invitations: PendingInvitation[];
  sharedExpenses: SharedExpense[];
  settlements: Settlement[];
  memberNames: Map<string, string>;
  imports: ImportRecord[];
  unusual: { categoryId: string; name: string; current: Cents; average: Cents; months: number }[];
  states: NotificationState[];
}

export function buildNotifications(input: NotificationInput, prefs: NotificationPrefs = {}): AppNotification[] {
  if (prefs.in_app === false) return [];
  const { today } = input;
  const month = monthOf(today);
  const out: Omit<AppNotification, 'read'>[] = [];

  for (const c of input.categoryUsage) {
    if (!c.target || c.target <= 0) continue;
    const used = c.spent / c.target;
    if (used >= 1) {
      out.push({ key: `budget-over:${month}:${c.id}`, topic: 'budget', important: true, icon: 'alert-triangle', title: `${c.name} budget exceeded`, body: `${input.currencyFmt(c.spent)} spent of ${input.currencyFmt(c.target)}.`, href: '/budget', date: today });
    } else if (used * 100 >= input.warnThreshold) {
      out.push({ key: `budget-near:${month}:${c.id}`, topic: 'budget', important: false, icon: 'gauge', title: `${c.name} budget at ${Math.round(used * 100)}%`, body: `${input.currencyFmt(c.target - c.spent)} left this month.`, href: '/budget', date: today });
    }
  }

  for (const r of input.recurring) {
    if (r.direction !== 'out') continue;
    const next = occurrences(r, today, addDays(today, Math.max(r.reminder_days, 0))).find((d) => d >= r.next_due);
    if (next) {
      const days = daysBetween(today, next);
      const sub = r.kind === 'subscription' || r.kind === 'software' || r.kind === 'gym';
      out.push({
        key: `bill:${r.id}:${next}`,
        topic: 'bills',
        important: days <= 1,
        icon: sub ? 'repeat' : 'receipt',
        title: `${r.name} ${sub ? 'renews' : 'is due'} ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`,
        body: `${input.currencyFmt(r.amount, r.currency)} on ${next}.`,
        href: '/recurring',
        date: next,
      });
    }
    if (r.status === 'cancel_planned' && r.cancel_by) {
      const d = daysBetween(today, r.cancel_by);
      if (d >= 0 && d <= 7) {
        out.push({ key: `cancel:${r.id}:${r.cancel_by}`, topic: 'bills', important: true, icon: 'scissors', title: `Cancel ${r.name} by ${r.cancel_by}`, body: 'You planned to cancel this subscription. StashIt never cancels or charges anything for you.', href: '/recurring', date: r.cancel_by });
      }
    }
  }

  for (const g of input.goals) {
    if (g.status === 'archived') continue;
    const p = goalProgress(g, input.contributions, today);
    const reached = p.milestones.filter((m) => m.reached).map((m) => m.pct);
    const top = reached[reached.length - 1];
    if (top) {
      out.push({
        key: `goal-milestone:${g.id}:${top}`,
        topic: 'goals',
        important: top === 1,
        icon: top === 1 ? 'party-popper' : 'flag',
        title: top === 1 ? `Goal reached: ${g.name}!` : `${g.name} is ${Math.round(top * 100)}% funded`,
        body: top === 1 && g.reward_title ? `Time for your reward: ${g.reward_title}.` : `${input.currencyFmt(p.saved, g.currency)} of ${input.currencyFmt(g.target_amount, g.currency)}.`,
        href: '/goals',
        date: today,
      });
    }
    if (g.status === 'active' && p.daysLeft != null && p.daysLeft >= 0 && p.daysLeft <= 14 && !p.complete) {
      out.push({ key: `goal-deadline:${g.id}:${g.target_date}`, topic: 'goals', important: true, icon: 'clock', title: `${g.name}: ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} to go`, body: `${input.currencyFmt(p.remaining, g.currency)} still to save.`, href: '/goals', date: today });
    }
  }

  for (const i of input.invitations) {
    out.push({ key: `invite:${i.invitation_id}`, topic: 'partner', important: true, icon: 'heart-handshake', title: `${i.invited_by_name ?? 'Someone'} invited you to “${i.household_name}”`, body: 'Accept or decline in Together. Nothing is shared until you accept.', href: '/together', date: today });
  }
  for (const e of input.sharedExpenses) {
    if (e.created_by === input.userId || daysBetween(e.created_at.slice(0, 10), today) > 7) continue;
    out.push({ key: `shared:${e.id}`, topic: 'partner', important: false, icon: 'users', title: `${input.memberNames.get(e.created_by ?? '') ?? 'A member'} added a shared expense`, body: `${e.description} — ${input.currencyFmt(e.amount, e.currency)}.`, href: '/together', date: e.expense_date });
  }
  for (const s of input.settlements) {
    if (s.status !== 'pending' || s.created_by === input.userId || ![s.from_user, s.to_user].includes(input.userId)) continue;
    out.push({ key: `settle:${s.id}`, topic: 'partner', important: true, icon: 'hand-coins', title: 'Confirm a settlement', body: `${input.memberNames.get(s.from_user) ?? 'A member'} recorded paying ${input.currencyFmt(s.amount, s.currency)}.`, href: '/together', date: s.settled_on });
  }

  for (const u of input.unusual) {
    out.push({ key: `unusual:${month}:${u.categoryId}`, topic: 'insights', important: false, icon: 'activity', title: `Unusual ${u.name.toLowerCase()} spending`, body: `${input.currencyFmt(u.current)} so far vs a ${u.months}-month average of ${input.currencyFmt(u.average)}.`, href: '/analytics', date: today });
  }

  for (const imp of input.imports) {
    if (daysBetween(imp.created_at.slice(0, 10), today) > 1) continue;
    out.push({ key: `import:${imp.id}`, topic: 'imports', important: false, icon: 'file-check', title: 'Import saved', body: `${imp.row_count} transaction${imp.row_count === 1 ? '' : 's'} from ${imp.bank.replace(/_/g, ' ')}.`, href: '/transactions', date: imp.created_at.slice(0, 10) });
  }

  const states = new Map(input.states.map((s) => [s.key, s]));
  const enabled = (t: NotificationTopic) => prefs[t] !== false;
  return out
    .filter((n) => enabled(n.topic) && (prefs.frequency !== 'important' || n.important) && !states.get(n.key)?.dismissed_at)
    .map((n) => ({ ...n, read: !!states.get(n.key)?.read_at }))
    .sort((a, b) => Number(a.read) - Number(b.read) || Number(b.important) - Number(a.important) || a.date.localeCompare(b.date));
}
