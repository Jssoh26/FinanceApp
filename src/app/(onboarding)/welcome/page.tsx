'use client';

import { useEffect, useState } from 'react';
import { useFinance } from '@/components/FinanceProvider';
import { draftFromProfile, profilePatch, ProfileFields, type ProfileDraft } from '@/components/ProfileFields';
import { ChoiceGroup, MultiChoice } from '@/components/choices';
import { MoneyInput } from '@/components/inputs';
import { Alert, Confetti, Segmented, Toggle } from '@/components/ui';
import { Icon } from '@/components/Icon';
import { Logo, Mascot } from '@/components/brand';
import { authFirstName, createHousehold, insertRow, inviteToHousehold, updateProfile } from '@/lib/data';
import { browserTimeZone } from '@/lib/locale';
import { buildStarterPlan, GOAL_CHOICES, LIFESTYLE_ITEMS, RANGE_LABELS, type Level, type Questionnaire, type Range } from '@/lib/personalise';
import { ACCENTS, applyAppearance, THEMES } from '@/lib/theme';
import type { Accent, OnboardingStep, Theme } from '@/lib/types';
import type { Cents } from '@/lib/money';

const STEPS: { key: OnboardingStep; title: string; blurb: string }[] = [
  { key: 'profile', title: 'About you', blurb: 'So dates, money and greetings look right.' },
  { key: 'household', title: 'Who you manage money for', blurb: 'Solo, with a partner or as a family. Nothing is shared without your say-so.' },
  { key: 'work', title: 'Work & income', blurb: 'Ranges are enough. Skip anything you prefer not to say.' },
  { key: 'habits', title: 'Spending & commitments', blurb: 'A rough picture helps StashIt suggest a sensible starting plan.' },
  { key: 'lifestyle', title: 'Your lifestyle', blurb: 'Where does your money tend to go?' },
  { key: 'goals', title: 'What are you saving for?', blurb: 'Pick as many as you like.' },
  { key: 'plan', title: 'Your starter plan', blurb: 'Suggestions based only on your answers — you can change everything later.' },
];

const RANGES: Range[] = ['none', 'lt1k', '1k_3k', '3k_5k', '5k_8k', '8k_12k', 'gt12k', 'prefer_not'];
const rangeOpts = (cur: string) => RANGES.map((r) => ({ value: r, label: r === 'none' || r === 'prefer_not' ? RANGE_LABELS[r] : `${cur} ${RANGE_LABELS[r]}` }));

export default function WelcomePage() {
  const { data, reload, currency: mainCurrency } = useFinance();
  const p = data.profile;
  const startIndex = Math.max(0, STEPS.findIndex((s) => s.key === p.onboarding_step));
  const [step, setStep] = useState(startIndex);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(p, browserTimeZone()));
  const [draftErrors, setDraftErrors] = useState<Partial<Record<keyof ProfileDraft, string>>>({});
  useEffect(() => {
    if (p.first_name) return;
    // Pre-fill the first name given at sign-up (or by Google); it is only saved when the user continues.
    void authFirstName().then((given) => given && setDraft((d) => (d.first_name ? d : { ...d, first_name: given })));
  }, [p.first_name]);
  const [q, setQ] = useState<Questionnaire>(() => (p.questionnaire ?? {}) as Questionnaire);
  const [hhName, setHhName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [goalAmounts, setGoalAmounts] = useState<Record<string, Cents | null>>({});
  const [theme, setTheme] = useState<Theme>(p.theme);
  const [accent, setAccent] = useState<Accent>(p.accent);
  const [mascot, setMascot] = useState(p.mascot_enabled);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [party, setParty] = useState(0);
  const currency = draft.currency || mainCurrency;
  const s = STEPS[step];
  const setQ1 = <K extends keyof Questionnaire>(k: K, v: Questionnaire[K]) => setQ((x) => ({ ...x, [k]: v }));
  const plan = buildStarterPlan(q);

  async function save(next: number, extra: Parameters<typeof updateProfile>[0] = {}) {
    setError(null);
    setBusy(true);
    try {
      await updateProfile({ questionnaire: q as Record<string, unknown>, onboarding_step: STEPS[Math.min(next, STEPS.length - 1)].key, ...extra });
      setStep(next);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function next() {
    if (s.key === 'profile') {
      const { patch, errors } = profilePatch(draft);
      setDraftErrors(errors);
      if (Object.keys(errors).length) return setError('Check the highlighted fields.');
      return save(step + 1, patch);
    }
    if (s.key === 'household' && (q.managing === 'with_partner' || q.managing === 'family') && q.connectPartner === 'yes' && !data.households.length) {
      setBusy(true);
      setError(null);
      try {
        const name = hhName.trim() || (q.managing === 'family' ? 'Our family' : 'Us');
        const id = await createHousehold(name, q.managing === 'family' ? 'family' : 'couple', draft.display_name.trim() || draft.first_name.trim() || 'Me');
        if (inviteEmail.trim()) {
          const token = await inviteToHousehold(id, inviteEmail.trim(), 'adult');
          setInviteLink(`${window.location.origin}/invite?token=${encodeURIComponent(token)}`);
          setBusy(false);
          await updateProfile({ questionnaire: q as Record<string, unknown>, onboarding_step: 'work' });
          return; // show the link first; the user continues from there
        }
      } catch (e) {
        setBusy(false);
        return setError(e instanceof Error ? e.message : 'Could not set up the household.');
      }
      setBusy(false);
    }
    if (s.key === 'plan') return finish();
    return save(step + 1);
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      for (const g of plan.suggestedGoals) {
        const amt = goalAmounts[g.name];
        if (!amt || amt <= 0) continue; // only goals the user gave an amount for
        const choice = GOAL_CHOICES.find((c) => c.goalKind === g.kind);
        await insertRow('goals', { name: g.name.slice(0, 60), kind: g.kind, icon: choice?.icon ?? 'target', target_amount: amt, currency, frequency: 'monthly' });
      }
      await updateProfile({ questionnaire: q as Record<string, unknown>, onboarding_step: 'done', onboarding_completed_at: new Date().toISOString(), theme, accent, mascot_enabled: mascot });
      setParty((n) => n + 1);
      await reload();
      setTimeout(() => window.location.assign('/home'), 900);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not finish setup.');
    }
  }

  async function skipAll() {
    setBusy(true);
    try {
      const { patch, errors } = profilePatch(draft);
      await updateProfile({ ...(Object.keys(errors).length ? {} : patch), questionnaire: q as Record<string, unknown>, onboarding_step: 'skipped' });
      window.location.assign('/home');
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  return (
    <div className="onboard">
      <Confetti fire={party} cheer={mascot ? "You're all set!" : undefined} />
      <div className="row between" style={{ marginBottom: 8 }}>
        <Logo size={32} />
        <button className="ghost small" onClick={skipAll} disabled={busy}>
          Skip setup
        </button>
      </div>
      <div className="stepper" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS.length} aria-valuenow={step + 1} aria-valuetext={`Step ${step + 1} of ${STEPS.length}: ${s.title}`}>
        {STEPS.map((x, i) => (
          <span key={x.key} className={i < step ? 'done' : i === step ? 'current' : undefined} />
        ))}
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Step {step + 1} of {STEPS.length}
      </p>
      <div className="row nowrap" style={{ gap: 14, margin: '8px 0 18px' }}>
        {p.mascot_enabled && <Mascot size={64} mood={s.key === 'plan' ? 'cheer' : 'happy'} />}
        <div>
          <h1 style={{ marginBottom: 2 }}>{s.title}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {s.blurb}
          </p>
        </div>
      </div>

      <div className="card fade-in" key={s.key}>
        {s.key === 'profile' && <ProfileFields draft={draft} onChange={setDraft} errors={draftErrors} />}

        {s.key === 'household' && (
          <>
            <ChoiceGroup
              label="I'm managing money…"
              value={q.managing}
              onChange={(v) => setQ1('managing', v)}
              options={[
                { value: 'individual', label: 'Just for me', icon: 'user' },
                { value: 'with_partner', label: 'With a partner', icon: 'heart' },
                { value: 'family', label: 'For my family', icon: 'users' },
              ]}
            />
            {(q.managing === 'with_partner' || q.managing === 'family') && !data.households.length && (
              <>
                <ChoiceGroup
                  label={q.managing === 'family' ? 'Invite family members now?' : 'Connect with your partner now?'}
                  value={q.connectPartner}
                  onChange={(v) => setQ1('connectPartner', v)}
                  options={[
                    { value: 'yes', label: 'Yes, set it up' },
                    { value: 'later', label: 'Later' },
                    { value: 'no', label: 'No' },
                  ]}
                />
                {q.connectPartner === 'yes' && (
                  <div className="card flat" style={{ background: 'var(--surface-2)' }}>
                    <div className="field">
                      <label htmlFor="hh-name">Name for your shared space</label>
                      <input id="hh-name" value={hhName} maxLength={60} placeholder={q.managing === 'family' ? 'Our family' : 'Us'} onChange={(e) => setHhName(e.target.value)} />
                    </div>
                    <div className="field">
                      <label htmlFor="hh-email">
                        Their email <span className="hint">optional — you can invite later from Together</span>
                      </label>
                      <input id="hh-email" type="email" autoComplete="off" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                    </div>
                    <p className="hint" style={{ margin: 0 }}>
                      They must accept the invitation. Even then they see nothing of yours until you choose what to share — by default only joint expenses.
                    </p>
                  </div>
                )}
                {inviteLink && (
                  <Alert kind="ok">
                    Invitation created. StashIt doesn&apos;t send emails on your behalf — share this private link with them (it expires in 7 days):
                    <div className="row nowrap" style={{ marginTop: 6 }}>
                      <input readOnly value={inviteLink} aria-label="Invitation link" onFocus={(e) => e.target.select()} />
                      <button type="button" className="small secondary" onClick={() => navigator.clipboard?.writeText(inviteLink)}>
                        <Icon name="copy" size={16} /> Copy
                      </button>
                    </div>
                  </Alert>
                )}
              </>
            )}
            <ChoiceGroup
              label="Relationship status (optional)"
              value={q.relationship}
              onChange={(v) => setQ1('relationship', v)}
              options={[
                { value: 'single', label: 'Single' },
                { value: 'relationship', label: 'In a relationship' },
                { value: 'married', label: 'Married' },
                { value: 'prefer_not', label: 'Prefer not to say' },
              ]}
            />
            <ChoiceGroup
              label="Children (optional)"
              value={q.children}
              onChange={(v) => setQ1('children', v)}
              options={[
                { value: 'none', label: 'None' },
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3plus', label: '3 or more' },
                { value: 'prefer_not', label: 'Prefer not to say' },
              ]}
            />
            <ChoiceGroup
              label="Do you share household expenses?"
              value={q.sharesHousehold}
              onChange={(v) => setQ1('sharesHousehold', v)}
              options={[
                { value: 'yes', label: 'Yes' },
                { value: 'partly', label: 'Partly' },
                { value: 'no', label: 'No' },
              ]}
            />
            <ChoiceGroup
              label="Do you support family members financially?"
              value={q.supportsFamily}
              onChange={(v) => setQ1('supportsFamily', v)}
              options={[
                { value: 'yes', label: 'Yes' },
                { value: 'sometimes', label: 'Sometimes' },
                { value: 'no', label: 'No' },
              ]}
            />
            <ChoiceGroup
              label="Living arrangement"
              value={q.living}
              onChange={(v) => setQ1('living', v)}
              options={[
                { value: 'alone', label: 'Alone' },
                { value: 'family', label: 'With family' },
                { value: 'partner', label: 'With partner' },
                { value: 'housemates', label: 'With housemates' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </>
        )}

        {s.key === 'work' && (
          <>
            <ChoiceGroup
              label="Employment"
              value={q.employment}
              onChange={(v) => setQ1('employment', v)}
              options={[
                { value: 'student', label: 'Student', icon: 'graduation-cap' },
                { value: 'full_time', label: 'Full-time', icon: 'briefcase' },
                { value: 'part_time', label: 'Part-time', icon: 'clock' },
                { value: 'self_employed', label: 'Self-employed', icon: 'store' },
                { value: 'business_owner', label: 'Business owner', icon: 'building' },
                { value: 'freelancer', label: 'Freelancer', icon: 'laptop' },
                { value: 'unemployed', label: 'Between jobs' },
                { value: 'other', label: 'Other' },
              ]}
            />
            <ChoiceGroup label="Monthly income (after tax)" value={q.incomeRange} onChange={(v) => setQ1('incomeRange', v)} options={rangeOpts(currency)} />
            <ChoiceGroup
              label="How often are you paid?"
              value={q.incomeFrequency}
              onChange={(v) => setQ1('incomeFrequency', v)}
              options={[
                { value: 'monthly', label: 'Monthly' },
                { value: 'biweekly', label: 'Every 2 weeks' },
                { value: 'weekly', label: 'Weekly' },
                { value: 'irregular', label: 'It varies' },
              ]}
            />
            <MultiChoice
              label="Income sources"
              value={q.incomeSources ?? []}
              onChange={(v) => setQ1('incomeSources', v)}
              options={[
                { value: 'salary', label: 'Salary' },
                { value: 'allowance', label: 'Allowance' },
                { value: 'freelance', label: 'Freelance' },
                { value: 'business', label: 'Business' },
                { value: 'investments', label: 'Investments' },
                { value: 'rental', label: 'Rental' },
                { value: 'other', label: 'Other' },
              ]}
            />
          </>
        )}

        {s.key === 'habits' && (
          <>
            <ChoiceGroup label="Typical monthly spending" value={q.spendingRange} onChange={(v) => setQ1('spendingRange', v)} options={rangeOpts(currency)} />
            <ChoiceGroup
              label="How often do you save?"
              value={q.savingsHabit}
              onChange={(v) => setQ1('savingsHabit', v)}
              options={[
                { value: 'regular', label: 'Every month' },
                { value: 'sometimes', label: 'Sometimes' },
                { value: 'rarely', label: 'Rarely' },
                { value: 'not_yet', label: 'Not yet' },
              ]}
            />
            <ChoiceGroup
              label="Emergency savings today"
              value={q.emergencyFund}
              onChange={(v) => setQ1('emergencyFund', v)}
              options={[
                { value: 'none', label: 'None yet' },
                { value: 'lt1m', label: 'Under 1 month' },
                { value: '1_3m', label: '1–3 months' },
                { value: '3_6m', label: '3–6 months' },
                { value: 'gt6m', label: '6+ months' },
              ]}
            />
            <MultiChoice
              label="Regular commitments"
              value={q.commitments ?? []}
              onChange={(v) => setQ1('commitments', v)}
              options={[
                { value: 'rent', label: 'Rent / mortgage' },
                { value: 'utilities', label: 'Utilities' },
                { value: 'insurance', label: 'Insurance' },
                { value: 'subscriptions', label: 'Subscriptions' },
                { value: 'family', label: 'Family support' },
                { value: 'childcare', label: 'Childcare / school' },
                { value: 'transport', label: 'Car / transport' },
              ]}
            />
            <MultiChoice
              label="Debts you're repaying"
              value={q.debts ?? []}
              onChange={(v) => setQ1('debts', v)}
              options={[
                { value: 'none', label: 'None' },
                { value: 'credit_card', label: 'Credit card' },
                { value: 'student', label: 'Student loan' },
                { value: 'car', label: 'Car loan' },
                { value: 'home', label: 'Home loan' },
                { value: 'personal', label: 'Personal loan' },
                { value: 'bnpl', label: 'Buy now, pay later' },
              ]}
            />
            <MultiChoice
              label="Top priorities"
              value={q.priorities ?? []}
              onChange={(v) => setQ1('priorities', v)}
              options={[
                { value: 'spend_less', label: 'Spend less' },
                { value: 'save_more', label: 'Save more' },
                { value: 'pay_debt', label: 'Pay off debt' },
                { value: 'invest', label: 'Start investing' },
                { value: 'track', label: 'Just see where it goes' },
                { value: 'together', label: 'Manage money together' },
              ]}
            />
          </>
        )}

        {s.key === 'lifestyle' && (
          <ul className="level-list" aria-label="How much you spend on each">
            {LIFESTYLE_ITEMS.map((it) => (
              <li key={it.key} className="level-row">
                <span className="level-label">
                  <span className="stat-icon" aria-hidden="true">
                    <Icon name={it.icon} size={16} />
                  </span>
                  {it.label}
                </span>
                <Segmented<Level | 'skip'>
                  label={`${it.label} spending level`}
                  size="sm"
                  fill
                  value={q.lifestyle?.[it.key] ?? 'skip'}
                  onChange={(v) => setQ((x) => ({ ...x, lifestyle: { ...(x.lifestyle ?? {}), [it.key]: v === 'skip' ? undefined : v } }))}
                  options={[
                    { value: 'skip', label: 'Not sure' },
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ]}
                />
              </li>
            ))}
          </ul>
        )}

        {s.key === 'goals' && (
          <>
            <MultiChoice label="I'd like to save for…" value={q.goals ?? []} onChange={(v) => setQ1('goals', v)} options={GOAL_CHOICES.map((g) => ({ value: g.key, label: g.label, icon: g.icon }))} />
            {(q.goals ?? []).includes('custom') && (
              <div className="field">
                <label htmlFor="custom-goal">Your own goal</label>
                <input id="custom-goal" maxLength={60} value={q.customGoal ?? ''} onChange={(e) => setQ1('customGoal', e.target.value)} />
              </div>
            )}
          </>
        )}

        {s.key === 'plan' && (
          <div className="stack">
            <div>
              <span className="badge primary">Suggestion</span>
              <h2 style={{ margin: '6px 0 2px' }}>{plan.structure.name}</h2>
              <p className="small muted" style={{ margin: 0 }}>
                {plan.structure.why}
              </p>
              <div className="grid grid-3" style={{ marginTop: 10 }}>
                {[
                  ['Needs', plan.structure.needs],
                  ['Wants', plan.structure.wants],
                  ['Savings', plan.structure.save],
                ].map(([l, v]) => (
                  <div key={l} className="achievement" style={{ justifyContent: 'space-between' }}>
                    <span>{l}</span>
                    <strong>{v}%</strong>
                  </div>
                ))}
              </div>
            </div>
            {[plan.emergency, plan.savings, ...plan.tips].filter(Boolean).map((sug) => (
              <div key={sug!.title} className="achievement" style={{ alignItems: 'flex-start' }}>
                <span className="stat-icon">
                  <Icon name="sparkles" size={16} />
                </span>
                <div>
                  <div style={{ fontWeight: 700 }}>{sug!.title}</div>
                  <div className="small">{sug!.detail}</div>
                  <div className="xs muted">Based on: {sug!.basis}</div>
                </div>
              </div>
            ))}
            {plan.unknowns.length > 0 && <p className="small muted">You skipped {plan.unknowns.join(' and ')}, so the plan doesn&apos;t include amounts for those. Real numbers replace these guesses as you add transactions.</p>}

            {plan.suggestedGoals.length > 0 && (
              <div>
                <h3>Create your goals</h3>
                <p className="small muted">Enter a target for each goal you want to create now. Leave it empty to skip — StashIt never fills in amounts for you.</p>
                {plan.suggestedGoals.map((g) => (
                  <div key={g.name} className="row nowrap" style={{ marginBottom: 8 }}>
                    <label htmlFor={`goal-${g.name}`} style={{ flex: 1, margin: 0 }} className="truncate">
                      {g.name}
                    </label>
                    <div style={{ width: 160 }}>
                      <MoneyInput id={`goal-${g.name}`} value={goalAmounts[g.name] ?? null} onChange={(v) => setGoalAmounts((a) => ({ ...a, [g.name]: v }))} placeholder={`Target (${currency})`} />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <h3>Make it yours</h3>
              <div className="field">
                <span style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>Theme</span>
                <Segmented
                  wrap
                  label="Theme"
                  value={theme}
                  onChange={(t) => {
                    setTheme(t);
                    applyAppearance({ theme: t, accent, motion: p.motion });
                  }}
                  options={THEMES}
                />
              </div>
              <div className="field">
                <span style={{ display: 'block', fontWeight: 600, fontSize: '0.9rem', marginBottom: 6 }}>Accent colour</span>
                <div className="choices" role="radiogroup" aria-label="Accent colour">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.value}
                      type="button"
                      className="choice"
                      role="radio"
                      aria-checked={accent === a.value}
                      onClick={() => {
                        setAccent(a.value);
                        applyAppearance({ theme, accent: a.value, motion: p.motion });
                      }}
                    >
                      <span className="swatch" style={{ background: a.swatch, width: 14, height: 14, borderRadius: 99 }} aria-hidden="true" />
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
              <Toggle checked={mascot} onChange={setMascot} label="Show Hazel the squirrel" hint="Hazel pops up with tips and celebrations. Turn off for a calmer look." />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div style={{ marginTop: 12 }}>
          <Alert kind="error">{error}</Alert>
        </div>
      )}

      <div className="onboard-foot">
        <button className="secondary foot-back" onClick={() => (step === 0 ? undefined : setStep(step - 1))} disabled={busy || step === 0}>
          <Icon name="arrow-left" size={18} /> <span className="foot-label">Back</span>
        </button>
        <div className="foot-actions">
          {s.key !== 'profile' && s.key !== 'plan' && (
            <button className="ghost" onClick={() => save(step + 1)} disabled={busy}>
              <span className="foot-long">Skip this step</span>
              <span className="foot-short" aria-hidden="true">
                Skip
              </span>
            </button>
          )}
          {inviteLink && s.key === 'household' ? (
            <button className="foot-next" onClick={() => save(step + 1)} disabled={busy}>
              Continue <Icon name="arrow-right" size={18} />
            </button>
          ) : (
            <button className="foot-next" onClick={next} disabled={busy} aria-busy={busy || undefined}>
              {busy ? 'Saving…' : s.key === 'plan' ? 'Finish' : 'Continue'} {!busy && <Icon name={s.key === 'plan' ? 'check' : 'arrow-right'} size={18} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
