/** Display labels and icons shared by several pages. */
import type { GoalKind, RecurringItem, Liability, Asset, TripKind, HouseholdRole, SplitMethod } from './types';

export const GOAL_KINDS: { value: GoalKind; label: string; icon: string }[] = [
  { value: 'emergency', label: 'Emergency fund', icon: 'life-buoy' },
  { value: 'vacation', label: 'Vacation', icon: 'plane' },
  { value: 'gadget', label: 'Gadget', icon: 'smartphone' },
  { value: 'house', label: 'Home', icon: 'house' },
  { value: 'vehicle', label: 'Vehicle', icon: 'car' },
  { value: 'wedding', label: 'Wedding', icon: 'heart' },
  { value: 'education', label: 'Education', icon: 'graduation-cap' },
  { value: 'retirement', label: 'Retirement', icon: 'sunset' },
  { value: 'debt', label: 'Debt payoff', icon: 'landmark' },
  { value: 'investment', label: 'Investing', icon: 'trending-up' },
  { value: 'milestone', label: 'Milestone', icon: 'flag' },
  { value: 'custom', label: 'Something else', icon: 'star' },
];
export const goalKindInfo = (k: GoalKind) => GOAL_KINDS.find((x) => x.value === k) ?? GOAL_KINDS[GOAL_KINDS.length - 1];

export const TRIP_KINDS: { value: TripKind; label: string; icon: string }[] = [
  { value: 'trip', label: 'Trip', icon: 'plane' },
  { value: 'birthday', label: 'Birthday', icon: 'gift' },
  { value: 'anniversary', label: 'Anniversary', icon: 'heart' },
  { value: 'wedding', label: 'Wedding', icon: 'heart-handshake' },
  { value: 'concert', label: 'Concert / event', icon: 'music' },
  { value: 'shopping', label: 'Shopping', icon: 'shopping-bag' },
  { value: 'occasion', label: 'Celebration', icon: 'party-popper' },
  { value: 'custom', label: 'Other', icon: 'star' },
];
export const tripKindInfo = (k: TripKind) => TRIP_KINDS.find((x) => x.value === k) ?? TRIP_KINDS[TRIP_KINDS.length - 1];

export const RECURRING_KINDS: { value: RecurringItem['kind']; label: string; icon: string }[] = [
  { value: 'rent', label: 'Rent / mortgage', icon: 'home' },
  { value: 'utilities', label: 'Utilities', icon: 'zap' },
  { value: 'phone', label: 'Phone / internet', icon: 'wifi' },
  { value: 'insurance', label: 'Insurance', icon: 'shield' },
  { value: 'subscription', label: 'Subscription', icon: 'tv' },
  { value: 'gym', label: 'Gym / fitness', icon: 'dumbbell' },
  { value: 'software', label: 'Software', icon: 'laptop' },
  { value: 'loan', label: 'Loan repayment', icon: 'landmark' },
  { value: 'income', label: 'Income', icon: 'banknote' },
  { value: 'other', label: 'Other', icon: 'repeat' },
];
export const recurringKindInfo = (k: RecurringItem['kind']) => RECURRING_KINDS.find((x) => x.value === k) ?? RECURRING_KINDS[RECURRING_KINDS.length - 1];

export const LIABILITY_KINDS: { value: Liability['kind']; label: string; icon: string }[] = [
  { value: 'credit_card', label: 'Credit card', icon: 'credit-card' },
  { value: 'personal_loan', label: 'Personal loan', icon: 'hand-coins' },
  { value: 'education_loan', label: 'Education loan', icon: 'graduation-cap' },
  { value: 'vehicle_loan', label: 'Vehicle loan', icon: 'car' },
  { value: 'housing_loan', label: 'Housing loan', icon: 'house' },
  { value: 'bnpl', label: 'Buy now, pay later', icon: 'shopping-bag' },
  { value: 'other', label: 'Other debt', icon: 'landmark' },
];

export const ASSET_KINDS: { value: Asset['kind']; label: string; icon: string }[] = [
  { value: 'cash', label: 'Cash', icon: 'banknote' },
  { value: 'bank', label: 'Bank account', icon: 'landmark' },
  { value: 'savings', label: 'Savings', icon: 'piggy-bank' },
  { value: 'investment', label: 'Investments', icon: 'trending-up' },
  { value: 'retirement', label: 'Retirement (e.g. CPF)', icon: 'sunset' },
  { value: 'property', label: 'Property', icon: 'house' },
  { value: 'vehicle', label: 'Vehicle', icon: 'car' },
  { value: 'other', label: 'Other', icon: 'layers' },
];

export const ROLE_LABELS: Record<HouseholdRole, { label: string; detail: string }> = {
  admin: { label: 'Admin', detail: 'Manages members and household settings.' },
  adult: { label: 'Adult member', detail: 'Adds shared expenses and goals. Personal finances stay private unless they choose to share.' },
  read_only: { label: 'View only', detail: 'Sees what members share; cannot add or change anything.' },
  dependent: { label: 'Dependent', detail: 'A child or dependant with limited, supervised access.' },
};

export const SPLIT_LABELS: Record<SplitMethod, string> = {
  equal: 'Split equally',
  percentage: 'By percentage',
  custom: 'Custom amounts',
  income_ratio: 'By income ratio',
};

/** "Paid with" options. The values are what the database stores (transactions.payment_method). */
export const PAYMENT_METHODS: { value: string; label: string }[] = [
  { value: 'debit_card', label: 'Debit card' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'paynow', label: 'PayNow' },
  { value: 'ewallet', label: 'E-wallet' },
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'giro', label: 'GIRO' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
];
export const paymentMethodLabel = (v: string | null | undefined) => PAYMENT_METHODS.find((m) => m.value === v)?.label ?? null;

/**
 * Best "Paid with" value for a payment printed on a receipt ("NETS QR", "Visa", "GrabPay").
 * Card networks can't tell debit from credit, so they map to credit card; the user can change it.
 */
export function paymentMethodFromReceipt(printed: string | null): string {
  if (!printed) return '';
  const p = printed.toLowerCase();
  if (/paynow/.test(p)) return 'paynow';
  if (/nets|eftpos|debit/.test(p)) return 'debit_card';
  if (/cash/.test(p)) return 'cash';
  if (/grab|shopee|apple|google|samsung|alipay|wechat|paylah|favepay|ez-link|e-wallet/.test(p)) return 'ewallet';
  if (/visa|master|amex|american express|union|card|contactless/.test(p)) return 'credit_card';
  return 'other';
}
