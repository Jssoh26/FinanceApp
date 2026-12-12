import { describe, expect, it } from 'vitest';
import { detectRecurring, type DetectInput } from '../src/lib/recurringDetect';

const row = (date: string, merchant: string, amount: number, extra: Partial<DetectInput> = {}): DetectInput => ({ date, merchant, amount, currency: 'SGD', kind: 'expense', categoryId: 'c1', ...extra });

describe('detectRecurring', () => {
  const today = '2026-06-20';
  it('finds a steady monthly subscription and projects the next date', () => {
    const rows = ['2026-02-05', '2026-03-05', '2026-04-05', '2026-05-05', '2026-06-05'].map((d) => row(d, 'Streamflix', 1598));
    const [c] = detectRecurring(rows, [], today);
    expect(c.merchant).toBe('Streamflix');
    expect(c.frequency).toBe('monthly');
    expect(c.occurrences).toBe(5);
    expect(c.nextDue).toBe('2026-07-05');
    expect(c.amount).toBe(1598);
  });

  it('ignores merchants with irregular amounts or gaps', () => {
    const irregular = [row('2026-03-01', 'Grocer', 4200), row('2026-04-01', 'Grocer', 9100), row('2026-05-01', 'Grocer', 2500)];
    const gaps = [row('2026-01-03', 'Cafe', 500), row('2026-01-20', 'Cafe', 500), row('2026-03-30', 'Cafe', 500), row('2026-04-02', 'Cafe', 500)];
    expect(detectRecurring([...irregular, ...gaps], [], today)).toEqual([]);
  });

  it('skips items the user already tracks, income rows and stale patterns', () => {
    const rows = ['2026-03-10', '2026-04-10', '2026-05-10', '2026-06-10'].map((d) => row(d, 'Gym Co', 9900));
    expect(detectRecurring(rows, ['gym co'], today)).toEqual([]);
    expect(detectRecurring(rows.map((r) => ({ ...r, kind: 'income' })), [], today)).toEqual([]);
    expect(detectRecurring(rows, [], '2026-12-01')).toEqual([]);
  });

  it('needs only two charges for a yearly renewal', () => {
    const [c] = detectRecurring([row('2025-01-15', 'Cloud Storage', 12900), row('2026-01-15', 'Cloud Storage', 12900)], [], '2026-02-01');
    expect(c.frequency).toBe('yearly');
    expect(c.nextDue).toBe('2027-01-15');
  });

  it('keeps month-end anchors on short months', () => {
    const rows = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'].map((d) => row(d, 'Rent', 200000));
    const [c] = detectRecurring(rows, [], '2026-05-10');
    expect(c.nextDue).toBe('2026-05-31');
  });
});
