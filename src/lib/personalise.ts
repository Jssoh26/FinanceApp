/**
 * Onboarding questionnaire and the starter plan it produces. Everything here is a SUGGESTION based
 * only on what the user chose; it never invents income, spending or balances, and makes no
 * assumptions from relationship status, employment or lifestyle beyond what the user asked for.
 */

export type Range = 'none' | 'lt1k' | '1k_3k' | '3k_5k' | '5k_8k' | '8k_12k' | 'gt12k' | 'prefer_not';
export type Level = 'low' | 'medium' | 'high';

export interface Questionnaire {
  managing?: 'individual' | 'with_partner' | 'family';
  relationship?: 'single' | 'relationship' | 'married' | 'prefer_not';
  connectPartner?: 'yes' | 'later' | 'no';
  children?: 'none' | '1' | '2' | '3plus' | 'prefer_not';
  supportsFamily?: 'yes' | 'sometimes' | 'no';
  sharesHousehold?: 'yes' | 'partly' | 'no';
  living?: 'alone' | 'family' | 'partner' | 'housemates' | 'other';
  employment?: 'student' | 'full_time' | 'part_time' | 'self_employed' | 'business_owner' | 'freelancer' | 'unemployed' | 'other';
  incomeRange?: Range;
  incomeFrequency?: 'monthly' | 'biweekly' | 'weekly' | 'irregular';
  incomeSources?: string[];
  spendingRange?: Range;
  savingsHabit?: 'regular' | 'sometimes' | 'rarely' | 'not_yet';
  commitments?: string[];
  debts?: string[];
  emergencyFund?: 'none' | 'lt1m' | '1_3m' | '3_6m' | 'gt6m';
  priorities?: string[];
  lifestyle?: Partial<Record<LifestyleKey, Level>>;
  goals?: string[];
  customGoal?: string;
}

export type LifestyleKey = 'food' | 'shopping' | 'entertainment' | 'travel' | 'fitness' | 'transport' | 'subscriptions' | 'hobbies' | 'family' | 'social';

export const RANGE_LABELS: Record<Range, string> = {
  none: 'None',
  lt1k: 'Under 1,000',
  '1k_3k': '1,000 – 3,000',
  '3k_5k': '3,000 – 5,000',
  '5k_8k': '5,000 – 8,000',
  '8k_12k': '8,000 – 12,000',
  gt12k: 'Over 12,000',
  prefer_not: 'Prefer not to say',
};

/** [low, high] in whole currency units per month; null when unknown. */
export function rangeBounds(r: Range | undefined): [number, number] | null {
  switch (r) {
    case 'lt1k':
      return [0, 1000];
    case '1k_3k':
      return [1000, 3000];
    case '3k_5k':
      return [3000, 5000];
    case '5k_8k':
      return [5000, 8000];
    case '8k_12k':
      return [8000, 12000];
    case 'gt12k':
      return [12000, 12000];
    case 'none':
      return [0, 0];
    default:
      return null;
  }
}

export const LIFESTYLE_ITEMS: { key: LifestyleKey; label: string; icon: string; categoryKey: string }[] = [
  { key: 'food', label: 'Food & dining', icon: 'utensils', categoryKey: 'food' },
  { key: 'shopping', label: 'Shopping', icon: 'shopping-bag', categoryKey: 'shopping' },
  { key: 'entertainment', label: 'Entertainment', icon: 'clapperboard', categoryKey: 'entertainment' },
  { key: 'travel', label: 'Travel', icon: 'plane', categoryKey: 'travel' },
  { key: 'fitness', label: 'Fitness', icon: 'dumbbell', categoryKey: 'fitness' },
  { key: 'transport', label: 'Transport', icon: 'bus', categoryKey: 'transport' },
  { key: 'subscriptions', label: 'Subscriptions', icon: 'repeat', categoryKey: 'subscriptions' },
  { key: 'hobbies', label: 'Hobbies', icon: 'palette', categoryKey: 'recreation' },
  { key: 'family', label: 'Family commitments', icon: 'users', categoryKey: 'family' },
  { key: 'social', label: 'Social activities', icon: 'party-popper', categoryKey: 'entertainment' },
];

export const GOAL_CHOICES: { key: string; label: string; icon: string; goalKind: string }[] = [
  { key: 'emergency', label: 'Emergency fund', icon: 'life-buoy', goalKind: 'emergency' },
  { key: 'vacation', label: 'A vacation', icon: 'plane', goalKind: 'vacation' },
  { key: 'house', label: 'A home', icon: 'house', goalKind: 'house' },
  { key: 'vehicle', label: 'A vehicle', icon: 'car', goalKind: 'vehicle' },
  { key: 'education', label: 'Education', icon: 'graduation-cap', goalKind: 'education' },
  { key: 'marriage', label: 'Wedding / marriage', icon: 'heart', goalKind: 'wedding' },
  { key: 'retirement', label: 'Retirement', icon: 'sunset', goalKind: 'retirement' },
  { key: 'debt', label: 'Reduce debt', icon: 'landmark', goalKind: 'debt' },
  { key: 'investment', label: 'Investment capital', icon: 'trending-up', goalKind: 'investment' },
  { key: 'discipline', label: 'Better money habits', icon: 'sparkles', goalKind: 'milestone' },
  { key: 'custom', label: 'Something else', icon: 'star', goalKind: 'custom' },
];

export interface Suggestion {
  title: string;
  detail: string;
  basis: string;
}

export interface StarterPlan {
  structure: { name: string; needs: number; wants: number; save: number; why: string };
  emergency: Suggestion | null;
  savings: Suggestion | null;
  focusCategories: string[]; // category system keys to highlight
  suggestedGoals: { kind: string; name: string }[];
  tips: Suggestion[];
  connectPartner: boolean;
  /** Questions the user skipped, so the UI can say what the plan does not know. */
  unknowns: string[];
}

const mid = (b: [number, number]) => (b[0] === b[1] ? b[0] : Math.round((b[0] + b[1]) / 2));

export function buildStarterPlan(q: Questionnaire): StarterPlan {
  const unknowns: string[] = [];
  const income = rangeBounds(q.incomeRange);
  const spending = rangeBounds(q.spendingRange);
  if (!income) unknowns.push('income');
  if (!spending) unknowns.push('typical spending');

  const irregular = q.incomeFrequency === 'irregular' || ['freelancer', 'self_employed', 'business_owner'].includes(q.employment ?? '');
  const hasDebt = (q.debts ?? []).some((d) => d !== 'none');
  const student = q.employment === 'student';

  let structure: StarterPlan['structure'];
  if (hasDebt && (q.priorities ?? []).includes('pay_debt')) {
    structure = { name: '50 / 20 / 30 (debt focus)', needs: 50, wants: 20, save: 30, why: 'You said paying down debt is a priority, so more goes to savings and repayments.' };
  } else if (irregular) {
    structure = { name: 'Pay yourself first', needs: 55, wants: 25, save: 20, why: 'Your income varies, so set savings aside as soon as money arrives and budget from what remains.' };
  } else if (student) {
    structure = { name: '60 / 30 / 10', needs: 60, wants: 30, save: 10, why: 'A gentler savings share while studying — build the habit first.' };
  } else {
    structure = { name: '50 / 30 / 20', needs: 50, wants: 30, save: 20, why: 'A simple, widely used split: needs, wants and savings.' };
  }

  let emergency: Suggestion | null = null;
  const months = irregular || (q.children && !['none', 'prefer_not'].includes(q.children)) || q.supportsFamily === 'yes' ? 6 : 3;
  if (spending && spending[1] > 0) {
    emergency = {
      title: `Emergency fund: ${months} months of spending`,
      detail: `About ${(spending[0] * months).toLocaleString('en-SG')} – ${(spending[1] * months).toLocaleString('en-SG')} in your currency.`,
      basis: `Your typical monthly spending (${RANGE_LABELS[q.spendingRange!]}) × ${months} months${months === 6 ? ' — longer because your income varies or others depend on you' : ''}.`,
    };
  } else if (q.emergencyFund !== 'gt6m') {
    emergency = { title: `Emergency fund: ${months} months of spending`, detail: 'Add a few weeks of transactions and StashIt will turn this into an amount.', basis: 'You skipped typical spending, so no amount is suggested yet.' };
  }

  let savings: Suggestion | null = null;
  if (income && income[1] > 0) {
    const m = mid(income);
    savings = {
      title: `Savings target: ${structure.save}% of income`,
      detail: `Around ${Math.round((m * structure.save) / 100).toLocaleString('en-SG')} a month if your income is near the middle of your range.`,
      basis: `Your stated income range (${RANGE_LABELS[q.incomeRange!]}) and the ${structure.name} structure. Update it once real income is recorded.`,
    };
  }

  const focus = new Set<string>();
  for (const item of LIFESTYLE_ITEMS) if (q.lifestyle?.[item.key] === 'high') focus.add(item.categoryKey);
  if ((q.commitments ?? []).includes('rent')) focus.add('housing');
  if ((q.commitments ?? []).includes('insurance')) focus.add('insurance');
  if ((q.commitments ?? []).includes('subscriptions')) focus.add('subscriptions');

  const suggestedGoals = (q.goals ?? [])
    .map((k) => GOAL_CHOICES.find((g) => g.key === k))
    .filter((g): g is (typeof GOAL_CHOICES)[number] => !!g)
    .map((g) => ({ kind: g.goalKind, name: g.key === 'custom' && q.customGoal ? q.customGoal.slice(0, 60) : g.label }));
  if (q.emergencyFund && ['none', 'lt1m'].includes(q.emergencyFund) && !suggestedGoals.some((g) => g.kind === 'emergency')) {
    suggestedGoals.unshift({ kind: 'emergency', name: 'Emergency fund' });
  }

  const tips: Suggestion[] = [];
  if (q.savingsHabit === 'rarely' || q.savingsHabit === 'not_yet') {
    tips.push({ title: 'Start with a tiny weekly deposit', detail: 'Try the 7-Day Savings Challenge — any amount counts.', basis: 'You said saving is not a habit yet.' });
  }
  if ((q.lifestyle?.subscriptions ?? 'low') !== 'low') {
    tips.push({ title: 'List your subscriptions', detail: 'Add them under Bills & subscriptions to see the yearly total and renewal dates.', basis: 'You rated subscriptions medium or high.' });
  }
  if (hasDebt) {
    tips.push({ title: 'Compare snowball and avalanche', detail: 'Add your debts to see which payoff order saves you the most interest.', basis: 'You told us you have debt repayments.' });
  }
  if (q.sharesHousehold === 'yes' || q.sharesHousehold === 'partly') {
    tips.push({ title: 'Split shared costs fairly', detail: 'Shared expenses can be split 50/50, by percentage, custom amounts or by income.', basis: 'You share household expenses.' });
  }

  return {
    structure,
    emergency,
    savings,
    focusCategories: [...focus],
    suggestedGoals,
    tips,
    connectPartner: q.connectPartner === 'yes' || q.managing === 'with_partner',
    unknowns,
  };
}

/** How complete the profile questionnaire is (for the progress ring on Home). */
export function questionnaireCompletion(q: Questionnaire): number {
  const keys: (keyof Questionnaire)[] = ['managing', 'living', 'employment', 'incomeRange', 'spendingRange', 'savingsHabit', 'emergencyFund', 'goals', 'lifestyle'];
  const done = keys.filter((k) => {
    const v = q[k];
    return Array.isArray(v) ? v.length > 0 : v && typeof v === 'object' ? Object.keys(v).length > 0 : v != null;
  }).length;
  return done / keys.length;
}
