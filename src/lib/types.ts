import type { Cents } from './money';
import type { DateFormat } from './locale';

export type TxnKind = 'expense' | 'income' | 'transfer' | 'refund' | 'savings' | 'debt_payment';
export type Direction = 'debit' | 'credit';
export type SpendSource = 'imported' | 'manual';
export type CategoryKind = 'expense' | 'income' | 'savings' | 'debt_payment';

export const TXN_KINDS: TxnKind[] = ['expense', 'income', 'transfer', 'refund', 'savings', 'debt_payment'];
export const KIND_LABELS: Record<TxnKind, string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer (own accounts)',
  refund: 'Refund',
  savings: 'Savings / investing',
  debt_payment: 'Debt repayment',
};
/** Only these kinds ever count as spending. */
export const SPENDING_KINDS: TxnKind[] = ['expense', 'refund'];

export interface Category {
  id: string;
  user_id?: string;
  name: string;
  color: string;
  sort_order: number;
  covered_by_bills: boolean;
  default_target: Cents | null;
  icon: string | null;
  parent_id: string | null;
  kind: CategoryKind;
  system_key: string | null;
  archived: boolean;
}

/** A saved transaction. Amount is positive cents in `currency`; direction records the statement column. */
export interface Transaction {
  id: string;
  user_id: string;
  import_id: string | null;
  txn_date: string;
  description: string;
  amount: Cents;
  direction: Direction;
  kind: TxnKind;
  category_id: string | null;
  needs_review: boolean;
  note: string | null;
  merchant: string | null;
  currency: string;
  original_amount: Cents | null;
  original_currency: string | null;
  reference: string | null;
  source: 'statement' | 'csv' | 'receipt' | 'manual' | 'recurring';
  confidence: number | null;
  payment_method: string | null;
  account_id: string | null;
  trip_id: string | null;
  household_id: string | null;
  created_at: string;
}

export interface ManualEntry {
  id: string;
  month: string; // YYYY-MM
  category_id: string;
  amount: Cents;
  note: string | null;
}

export interface MonthCategorySetting {
  month: string; // YYYY-MM
  category_id: string;
  target: Cents | null;
  carryover: Cents | null;
  source: SpendSource | null;
}

export interface BudgetSettings {
  available_balance: Cents;
  upcoming_bills: Cents;
  savings_set_aside: Cents;
  reset_date: string | null;
  use_history: boolean;
  monthly_budget: Cents | null;
  weekly_budget: Cents | null;
  daily_limit: Cents | null;
  include_recurring: boolean;
  include_goal_plans: boolean;
  warn_threshold: number;
}

export interface ImportRecord {
  id: string;
  bank: string;
  period_start: string | null;
  period_end: string | null;
  row_count: number;
  created_at: string;
  source_type: string;
  currency: string;
}

export interface MerchantRule {
  id: string;
  pattern: string;
  kind: TxnKind;
  category_id: string | null;
}

export type Theme = 'system' | 'light' | 'dark' | 'pastel';
export type Accent = 'sprout' | 'ocean' | 'violet' | 'coral' | 'berry' | 'amber';
export type OnboardingStep = 'profile' | 'household' | 'work' | 'habits' | 'lifestyle' | 'goals' | 'plan' | 'done' | 'skipped';

export interface NotificationPrefs {
  in_app?: boolean;
  browser?: boolean;
  budget?: boolean;
  bills?: boolean;
  goals?: boolean;
  partner?: boolean;
  insights?: boolean;
  imports?: boolean;
  frequency?: 'all' | 'important';
}

export interface Profile {
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  phone_e164: string | null;
  phone_country: string | null;
  country: string | null;
  date_of_birth: string | null;
  language: string;
  time_zone: string;
  currency: string;
  date_format: DateFormat;
  month_start_day: number;
  default_period: 'week' | 'month' | 'quarter' | 'year';
  dashboard_view: 'personal' | 'joint' | 'household';
  theme: Theme;
  accent: Accent;
  mascot_enabled: boolean;
  motion: 'system' | 'full' | 'reduced';
  receipt_retention: 'discard' | 'keep';
  notification_prefs: NotificationPrefs;
  questionnaire: Record<string, unknown>;
  onboarding_step: OnboardingStep;
  onboarding_completed_at: string | null;
}

export interface Account {
  id: string;
  name: string;
  kind: 'bank' | 'credit_card' | 'debit_card' | 'ewallet' | 'cash' | 'investment' | 'other';
  institution: string | null;
  currency: string;
  archived: boolean;
}

export interface FxRate {
  base: string;
  quote: string;
  rate_date: string;
  rate: number;
  source: 'ecb' | 'manual' | 'statement';
}

export type GoalKind = 'emergency' | 'gadget' | 'vacation' | 'wedding' | 'house' | 'vehicle' | 'education' | 'retirement' | 'debt' | 'investment' | 'milestone' | 'custom';
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'none';

export interface Goal {
  id: string;
  user_id: string;
  household_id: string | null;
  name: string;
  kind: GoalKind;
  icon: string | null;
  color: string | null;
  target_amount: Cents;
  currency: string;
  start_date: string;
  target_date: string | null;
  frequency: Frequency;
  planned_contribution: Cents | null;
  reward_title: string | null;
  reward_note: string | null;
  reward_claimed_at: string | null;
  status: 'active' | 'paused' | 'completed' | 'archived';
  completed_at: string | null;
}

export interface GoalContribution {
  id: string;
  goal_id: string;
  user_id: string;
  amount: Cents; // negative = withdrawal
  contributed_on: string;
  note: string | null;
  created_at: string;
}

export type TripKind = 'trip' | 'birthday' | 'anniversary' | 'wedding' | 'concert' | 'shopping' | 'occasion' | 'custom';

export interface Trip {
  id: string;
  user_id: string;
  household_id: string | null;
  name: string;
  kind: TripKind;
  destination: string | null;
  start_date: string;
  end_date: string;
  budget: Cents;
  currency: string;
  goal_id: string | null;
  participants: string[];
  notes: string | null;
  status: 'planning' | 'active' | 'completed' | 'cancelled';
}

export interface TripBudgetLine {
  id: string;
  trip_id: string;
  label: string;
  planned: Cents;
  sort_order: number;
}

export type RecurringFrequency = 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'yearly';

export interface RecurringItem {
  id: string;
  user_id: string;
  household_id: string | null;
  name: string;
  kind: 'rent' | 'utilities' | 'phone' | 'insurance' | 'subscription' | 'gym' | 'software' | 'loan' | 'other' | 'income';
  direction: 'out' | 'in';
  amount: Cents;
  currency: string;
  frequency: RecurringFrequency;
  next_due: string;
  category_id: string | null;
  status: 'active' | 'paused' | 'cancel_planned' | 'cancelled';
  cancel_by: string | null;
  reminder_days: number;
  notes: string | null;
}

export interface Liability {
  id: string;
  name: string;
  kind: 'credit_card' | 'personal_loan' | 'education_loan' | 'vehicle_loan' | 'housing_loan' | 'bnpl' | 'other';
  balance: Cents;
  original_balance: Cents | null;
  currency: string;
  interest_rate: number | null;
  min_payment: Cents | null;
  due_day: number | null;
  is_estimate: boolean;
  notes: string | null;
}

export interface LiabilityPayment {
  id: string;
  liability_id: string;
  paid_on: string;
  amount: Cents;
  note: string | null;
}

export interface Asset {
  id: string;
  name: string;
  kind: 'cash' | 'savings' | 'bank' | 'investment' | 'retirement' | 'property' | 'vehicle' | 'other';
  value: Cents;
  currency: string;
  is_estimate: boolean;
  as_of: string;
  notes: string | null;
}

export interface NetWorthSnapshot {
  snapshot_date: string;
  currency: string;
  assets: Cents;
  liabilities: Cents;
}

export type HouseholdRole = 'admin' | 'adult' | 'read_only' | 'dependent';

export interface Household {
  id: string;
  name: string;
  kind: 'couple' | 'family';
  created_by: string | null;
  created_at: string;
}

export interface HouseholdMember {
  household_id: string;
  user_id: string;
  role: HouseholdRole;
  display_name: string;
  joined_at: string;
}

export interface HouseholdInvitation {
  id: string;
  household_id: string;
  email: string;
  role: HouseholdRole;
  invited_by: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'revoked';
  expires_at: string;
  created_at: string;
}

export interface PendingInvitation {
  invitation_id: string;
  household_name: string;
  household_kind: 'couple' | 'family';
  invited_by_name: string | null;
  role: HouseholdRole;
  expires_at: string;
}

export type ShareScope = 'none' | 'joint_only' | 'selected_categories' | 'all';

export interface SharingSettings {
  household_id: string;
  user_id: string;
  share_scope: ShareScope;
  category_ids: string[];
  share_income: boolean;
  share_goals: boolean;
  share_budget: boolean;
}

export type SplitMethod = 'equal' | 'percentage' | 'custom' | 'income_ratio';

export interface SharedExpense {
  id: string;
  household_id: string;
  created_by: string | null;
  paid_by: string | null;
  description: string;
  amount: Cents;
  currency: string;
  expense_date: string;
  category_label: string | null;
  split_method: SplitMethod;
  trip_id: string | null;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface ExpenseSplit {
  shared_expense_id: string;
  user_id: string;
  share: Cents;
  percent: number | null;
}

export interface Settlement {
  id: string;
  household_id: string;
  from_user: string;
  to_user: string;
  amount: Cents;
  currency: string;
  settled_on: string;
  note: string | null;
  status: 'pending' | 'confirmed';
  created_by: string;
}

export type ChallengeTemplate = 'save_days_7' | 'save_days_30' | 'no_spend_weekend' | 'reduce_category' | 'save_amount' | 'couples_save' | 'holiday_save' | 'custom';

export interface Challenge {
  id: string;
  user_id: string;
  household_id: string | null;
  template: ChallengeTemplate;
  title: string;
  start_date: string;
  end_date: string;
  target_amount: Cents | null;
  category_id: string | null;
  goal_id: string | null;
  status: 'active' | 'completed' | 'abandoned';
  completed_at: string | null;
}

export interface WeeklyReview {
  week_start: string;
  completed_at: string;
  mood: 'great' | 'okay' | 'tough' | null;
  note: string | null;
}

export interface NotificationState {
  key: string;
  read_at: string | null;
  dismissed_at: string | null;
}
