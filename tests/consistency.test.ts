import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_CATEGORIES } from '@/lib/categories';

const root = path.resolve(__dirname, '..');

describe('project consistency', () => {
  it('SQL default categories match the TypeScript list', () => {
    const sql = readFileSync(path.join(root, 'supabase/migrations/20261130000300_functions.sql'), 'utf8');
    const rows = [...sql.matchAll(/\('([^']+)',\s+'(#[0-9A-F]{6})',\s+(\d+),\s+(true|false)\)/g)].map((m) => ({
      name: m[1],
      color: m[2],
      covered_by_bills: m[4] === 'true',
    }));
    expect(rows).toEqual(DEFAULT_CATEGORIES.map((c) => ({ name: c.name, color: c.color, covered_by_bills: !!c.covered_by_bills })));
  });

  it('every table created in the migrations has RLS enabled with four ownership policies', () => {
    const dir = path.join(root, 'supabase/migrations');
    const all = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n');
    const tables = [...all.matchAll(/create table public\.(\w+)/g)].map((m) => m[1]).sort();
    const rlsBlock = /foreach t in array array\[([\s\S]*?)\]/.exec(all)![1];
    const rlsTables = [...rlsBlock.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    expect(rlsTables).toEqual(tables);
    for (const op of ['select', 'insert', 'update', 'delete']) expect(all).toContain(`for ${op} to authenticated`);
  });

  it('migration files are versioned and ordered', () => {
    const files = readdirSync(path.join(root, 'supabase/migrations'));
    expect(files.every((f) => /^\d{14}_[a-z_]+\.sql$/.test(f))).toBe(true);
    expect([...files].sort()).toEqual(files);
  });

  it('client code never references a secret / service_role key and never logs with console.log', () => {
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const src = walk(path.join(root, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));
    for (const f of src) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/SERVICE_ROLE|SUPABASE_SECRET|sb_secret_[A-Za-z0-9]/);
      expect(text, f).not.toMatch(/console\.log\(/);
    }
  });
});
