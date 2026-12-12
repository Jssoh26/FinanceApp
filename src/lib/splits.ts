/**
 * Shared-expense splitting and "who owes whom". All shares are integer cents that add up exactly
 * to the expense amount (largest-remainder rounding), matching the database constraint.
 */
import type { Cents } from './money';
import type { ExpenseSplit, SharedExpense, Settlement, SplitMethod } from './types';

export interface SplitMember {
  userId: string;
  percent?: number; // for 'percentage'
  custom?: Cents; // for 'custom'
  income?: Cents; // for 'income_ratio' (monthly income the members agreed to use)
}

export interface SplitResult {
  ok: boolean;
  shares: { userId: string; share: Cents; percent: number | null }[];
  error?: string;
}

function largestRemainder(total: Cents, weights: number[]): Cents[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const floors = raw.map(Math.floor);
  let left = total - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    floors[o.i] += 1;
    left -= 1;
  }
  return floors;
}

export function computeSplit(amount: Cents, method: SplitMethod, members: SplitMember[]): SplitResult {
  if (!members.length) return { ok: false, shares: [], error: 'Choose at least one person to share this expense.' };
  if (amount <= 0) return { ok: false, shares: [], error: 'Enter an amount above zero.' };
  let weights: number[];
  switch (method) {
    case 'equal':
      weights = members.map(() => 1);
      break;
    case 'percentage': {
      const total = members.reduce((n, m) => n + (m.percent ?? 0), 0);
      if (Math.abs(total - 100) > 0.001) return { ok: false, shares: [], error: `Percentages add up to ${Number(total.toFixed(2))}%, not 100%.` };
      weights = members.map((m) => m.percent ?? 0);
      break;
    }
    case 'income_ratio': {
      if (members.some((m) => !m.income || m.income <= 0)) return { ok: false, shares: [], error: 'Enter a monthly income for everyone to split by income.' };
      weights = members.map((m) => m.income!);
      break;
    }
    case 'custom': {
      const total = members.reduce((n, m) => n + (m.custom ?? 0), 0);
      if (members.some((m) => (m.custom ?? 0) < 0)) return { ok: false, shares: [], error: 'Amounts cannot be negative.' };
      if (total !== amount) return { ok: false, shares: [], error: `Amounts add up to ${(total / 100).toFixed(2)}, not ${(amount / 100).toFixed(2)}.` };
      return { ok: true, shares: members.map((m) => ({ userId: m.userId, share: m.custom ?? 0, percent: null })) };
    }
  }
  const shares = largestRemainder(amount, weights);
  const wsum = weights.reduce((a, b) => a + b, 0);
  return {
    ok: true,
    shares: members.map((m, i) => ({ userId: m.userId, share: shares[i], percent: method === 'equal' ? null : Math.round((weights[i] / wsum) * 10000) / 100 })),
  };
}

export interface Balance {
  userId: string;
  paid: Cents; // paid for shared expenses
  owes: Cents; // sum of own shares
  net: Cents; // > 0: others owe this person
}

/**
 * Net position per member: what they paid minus their shares, adjusted by confirmed settlements
 * (paying someone back moves money from debtor to creditor).
 */
export function householdBalances(memberIds: string[], expenses: SharedExpense[], splits: ExpenseSplit[], settlements: Settlement[], includePending = false): Balance[] {
  const map = new Map<string, Balance>(memberIds.map((id) => [id, { userId: id, paid: 0, owes: 0, net: 0 }]));
  const get = (id: string) => {
    let b = map.get(id);
    if (!b) {
      b = { userId: id, paid: 0, owes: 0, net: 0 };
      map.set(id, b);
    }
    return b;
  };
  const expenseIds = new Set(expenses.map((e) => e.id));
  for (const e of expenses) if (e.paid_by) get(e.paid_by).paid += e.amount;
  for (const s of splits) if (expenseIds.has(s.shared_expense_id)) get(s.user_id).owes += s.share;
  for (const b of map.values()) b.net = b.paid - b.owes;
  for (const s of settlements) {
    if (s.status !== 'confirmed' && !includePending) continue;
    get(s.from_user).net += s.amount;
    get(s.to_user).net -= s.amount;
  }
  return [...map.values()];
}

/** Fewest transfers that settle everyone up (greedy largest debtor → largest creditor). */
export function suggestTransfers(balances: Balance[]): { from: string; to: string; amount: Cents }[] {
  const debtors = balances.filter((b) => b.net < 0).map((b) => ({ id: b.userId, amt: -b.net }));
  const creditors = balances.filter((b) => b.net > 0).map((b) => ({ id: b.userId, amt: b.net }));
  const out: { from: string; to: string; amount: Cents }[] = [];
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    if (pay > 0) out.push({ from: debtors[i].id, to: creditors[j].id, amount: pay });
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt === 0) i++;
    if (creditors[j].amt === 0) j++;
  }
  return out;
}
