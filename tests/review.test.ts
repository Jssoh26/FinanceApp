import { describe, expect, it } from 'vitest';
import { parseOcbcFrank } from '@/lib/parser/ocbc';
import { buildReview, buildSavePayload, balanceMismatches } from '@/lib/review';
import { categorise } from '@/lib/rules';
import { findOverlaps } from '@/lib/dedupe';
import { catId, fixturePages, testCategories } from './helpers';

async function review(saved: string[] = []) {
  const parsed = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic.pdf'));
  return buildReview(parsed, testCategories(), [], saved);
}

describe('merchant rules', () => {
  it('categorises the synthetic statement', async () => {
    const r = await review();
    const got = r.rows.map((x) => [x.kind, x.categoryId, x.needsReview]);
    expect(got).toEqual([
      ['expense', catId('Food'), false], // KOPITIAM (wrapped)
      ['expense', catId('Transport'), false], // BUS/MRT
      ['income', null, true], // PayNow in from a person — needs review
      ['expense', catId('Other'), true], // generic PayNow to a person — ambiguous
      ['expense', catId('School Related'), false], // NANYANG TECHNOLO
      ['expense', catId('Shopping & Lifestyle'), false], // LAUNDRY
      ['expense', catId('Shopping & Lifestyle'), false], // repeated purchase
      ['expense', catId('Food'), false], // NDL
      ['expense', catId('Shopping & Lifestyle'), false], // SHOPEE
      ['refund', catId('Shopping & Lifestyle'), false], // SHOPEE refund
      ['expense', catId('Bills'), false], // SINGTEL
      ['transfer', null, true], // own account
      ['expense', catId('Entertainment'), false], // NETFLIX
      ['income', null, false], // CASH REBATE
      ['income', null, false], // INTEREST
    ]);
  });

  it('user rules win over built-in rules', () => {
    const res = categorise(
      { type: 'FAST PAYMENT', description: 'FAST PAYMENT via PayNow-Mobile to Jamie', direction: 'debit' },
      [{ pattern: 'to Jamie', kind: 'expense', category: 'Food' }],
    );
    expect(res).toMatchObject({ kind: 'expense', category: 'Food', needsReview: false });
  });
});

describe('review and duplicate handling', () => {
  it('builds a payload with only included rows and no raw statement text', async () => {
    const r = await review();
    r.rows[2].include = false;
    const { payload, errors } = buildSavePayload(r);
    expect(errors).toEqual([]);
    expect(payload.transactions).toHaveLength(14);
    const json = JSON.stringify(payload);
    expect(json).not.toMatch(/xx-0000|OTHR|allowance|balance/i);
    expect(payload.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fingerprint is stable when the same statement is re-imported with different edits', async () => {
    const a = await review();
    const b = await review();
    b.rows[0].description = 'edited';
    b.rows[3].include = false;
    expect(a.fingerprint).toBe(b.fingerprint);
  });

  it('flags rows already saved from another statement, but keeps legitimate repeats', async () => {
    const first = await review();
    // Pretend only ONE of the two identical laundry purchases was saved previously.
    const saved = [first.rows[5].sourceHash];
    const second = await review(saved);
    expect(second.rows[5].possibleDuplicate).toBe(true);
    expect(second.rows[5].include).toBe(false);
    expect(second.rows[6].possibleDuplicate).toBe(false);
    expect(second.rows[6].include).toBe(true);
    expect(findOverlaps(['a', 'a', 'b'], ['a'])).toEqual(new Set([0]));
  });

  it('reports row errors and recomputes balance mismatches live after edits', async () => {
    const r = await review();
    expect(balanceMismatches(r).size).toBe(0);
    r.rows[1].debit = 999; // user typo
    expect([...balanceMismatches(r)]).toEqual([1]);
    r.rows[1].debit = null;
    const { errors } = buildSavePayload(r);
    expect(errors).toEqual([{ index: 1, message: 'Enter a debit or credit amount' }]);
  });

  it('excludes unreadable rows by default', async () => {
    const parsed = parseOcbcFrank(await fixturePages('ocbc-frank-synthetic-flags.pdf'));
    const r = await buildReview(parsed, testCategories(), [], []);
    expect(r.rows[1].include).toBe(false);
    expect(r.rows[4].parserIssues).toContain('balance_mismatch');
  });
});
