/**
 * DEV / TEST ONLY — a tiny stand-in for the parts of Supabase this app calls, so the UI can be
 * exercised end-to-end without a Supabase project. It is NOT Supabase and NOT secure:
 *   - /auth/v1/*  : in-memory email/password users, HS256 JWTs signed with a fixed local secret
 *                   MOCK_CONFIRM_EMAIL=1 requires email confirmation like a real project; the link
 *                   is exposed at /__mock/confirm-link?email= (no email is sent)
 *   - /storage/v1/*: in-memory files; access decided by the real storage.objects policies
 *   - /rest/v1/*  : translates the PostgREST query shapes used by this app into SQL against a
 *                   LOCAL PostgreSQL database, running each request as the `authenticated`
 *                   (or `anon`) role with request.jwt.claims set — so the real RLS policies,
 *                   grants and foreign keys from supabase/migrations decide what is allowed.
 *
 *   MOCK_DATABASE_URL=postgres://postgres@localhost:54329/finance_e2e node scripts/dev-mock-supabase.mjs
 *   then run the app with NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
 *
 * The database is reset on start. Never point this at a real Supabase database.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const DB = process.env.MOCK_DATABASE_URL;
const PORT = Number(process.env.MOCK_PORT ?? 54321);
if (!DB || /supabase\.(co|com|in)/i.test(DB)) {
  console.error('Set MOCK_DATABASE_URL to a throwaway LOCAL PostgreSQL database.');
  process.exit(2);
}
const SECRET = 'local-mock-secret-not-for-production';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

pg.types.setTypeParser(1700, (v) => (v == null ? null : Number(v))); // numeric → number (as PostgREST)
pg.types.setTypeParser(1082, (v) => v); // date → 'YYYY-MM-DD'
pg.types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz → ISO
const pool = new pg.Pool({ connectionString: DB, max: 8 });

// ---------- reset database ----------
{
  const c = await pool.connect();
  await c.query('drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists storage cascade; create schema public;');
  await c.query(readFileSync(path.join(root, 'supabase/tests/local_auth_stub.sql'), 'utf8'));
  for (const f of readdirSync(path.join(root, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
    await c.query(readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'));
  }
  c.release();
}
const columns = new Map(); // table → Set(columns)
const pkeys = new Map();
{
  const r = await pool.query(`select table_name, column_name from information_schema.columns where table_schema = 'public'`);
  for (const row of r.rows) {
    if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
    columns.get(row.table_name).add(row.column_name);
  }
  const pk = await pool.query(`select tc.table_name, kcu.column_name from information_schema.table_constraints tc join information_schema.key_column_usage kcu using (constraint_name, table_schema) where tc.table_schema='public' and tc.constraint_type='PRIMARY KEY' order by kcu.ordinal_position`);
  for (const row of pk.rows) pkeys.set(row.table_name, [...(pkeys.get(row.table_name) ?? []), row.column_name]);
}

// ---------- auth ----------
const users = new Map(); // email → {id, email, password}
const refreshTokens = new Map(); // token → user id
const pkceCodes = new Map(); // code → user id
const lastRecovery = new Map(); // email → link (for tests)
const lastConfirm = new Map(); // email → confirmation link (for tests)
const CONFIRM_EMAIL = process.env.MOCK_CONFIRM_EMAIL === '1';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(payload) {
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64(payload);
  const sig = crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
function verify(token) {
  const [h, b, s] = (token ?? '').split('.');
  if (!h || !b || !s) return null;
  const expect = crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url');
  if (expect !== s) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url').toString());
  if (p.exp * 1000 < Date.now()) return null;
  return p;
}
const userById = (id) => [...users.values()].find((u) => u.id === id);
function userJson(u) {
  return {
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email,
    email_confirmed_at: u.confirmed ?? null,
    confirmed_at: u.confirmed ?? null,
    phone: '',
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: u.meta ?? {},
    identities: [{ id: u.id, user_id: u.id, provider: 'email', identity_data: { email: u.email, sub: u.id }, created_at: u.created }],
    created_at: u.created,
    updated_at: u.created,
    last_sign_in_at: u.lastSignIn ?? null,
  };
}
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access_token = sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600, session_id: crypto.randomUUID() });
  const refresh_token = crypto.randomBytes(16).toString('hex');
  refreshTokens.set(refresh_token, u.id);
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token, user: userJson(u) };
}
function bearerUser(req) {
  const tok = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const p = verify(tok);
  return p ? userById(p.sub) : null;
}

// ---------- http helpers ----------
/** Like PostgREST: `Accept: application/vnd.pgrst.object+json` (supabase-js .single()) wants exactly one row. */
function sendRows(req, res, status, rows, extra = {}) {
  if ((req.headers.accept ?? '').includes('vnd.pgrst.object')) {
    if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null });
    return send(res, status, rows[0]);
  }
  return send(res, status, rows, extra);
}

function send(res, status, body, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, X-Total-Count',
    ...extra,
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}
async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString();
  return s ? JSON.parse(s) : {};
}
const ident = (table, col) => {
  if (!columns.get(table)?.has(col)) throw Object.assign(new Error(`column ${table}.${col} does not exist`), { code: '42703', status: 400 });
  return `"${col}"`;
};

function pgError(e, anon) {
  const status = e.status ?? ({ '23505': 409, '23503': 409, '42501': anon ? 401 : 403, '22023': 400, '22P02': 400, '23514': 400, '42703': 400, P0001: 400 }[e.code] ?? 500);
  return [status, { code: e.code ?? 'PGRST', message: e.message, details: e.detail ?? null, hint: e.hint ?? null }];
}

async function asRole(user, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${user ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(user ? { sub: user.id, role: 'authenticated', email: user.email } : { role: 'anon' })]);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or']);
function filterExpr(table, key, raw, values) {
  const col = ident(table, key);
  const m = /^(not\.)?(eq|neq|gt|gte|lt|lte|is|in|ilike|like)\.(.*)$/.exec(raw);
  if (!m) throw Object.assign(new Error(`unsupported filter ${raw}`), { status: 400 });
  const [, not, op, val] = m;
  let expr;
  if (op === 'is') expr = `${col} is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`;
  else if (op === 'in') {
    const items = val.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/^"|"$/g, ''));
    expr = `${col}::text in (${items.map((v) => (values.push(v), `$${values.length}`)).join(',')})`;
  } else if (op === 'ilike' || op === 'like') {
    values.push(val.replace(/\*/g, '%'));
    expr = `${col}::text ${op} $${values.length}`;
  } else {
    values.push(val);
    expr = `${col} ${{ eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]} $${values.length}`;
  }
  return not ? `not (${expr})` : expr;
}

function whereClause(table, params, values) {
  const parts = [];
  for (const [key, raw] of params) {
    if (key === 'or') {
      // or=(a.eq.1,b.eq.2) — flat lists only, which is all this app uses
      const inner = raw.replace(/^\(|\)$/g, '').split(',');
      parts.push(`(${inner.map((f) => { const i = f.indexOf('.'); return filterExpr(table, f.slice(0, i), f.slice(i + 1), values); }).join(' or ')})`);
      continue;
    }
    if (RESERVED.has(key)) continue;
    parts.push(filterExpr(table, key, raw, values));
  }
  return parts.length ? `where ${parts.join(' and ')}` : '';
}

async function handleRest(req, res, url) {
  const user = bearerUser(req);
  const segs = url.pathname.replace(/^\/rest\/v1\//, '').split('/');
  const values = [];
  try {
    if (segs[0] === 'rpc') {
      const fn = segs[1];
      if (!/^[a-z_]+$/.test(fn)) throw Object.assign(new Error('bad function'), { status: 400 });
      const args = req.method === 'POST' ? await readBody(req) : {};
      const named = Object.entries(args).map(([k, v]) => {
        values.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
        return `"${k}" => $${values.length}`;
      });
      // Like PostgREST: a set-returning function (returns table/setof) answers with an array of rows.
      const meta = await pool.query("select bool_or(proretset) as set from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace", [fn]);
      if (meta.rows[0]?.set) {
        const rows = await asRole(user, (c) => c.query(`select * from public."${fn}"(${named.join(', ')})`, values));
        return send(res, 200, rows.rows);
      }
      const rows = await asRole(user, (c) => c.query(`select public."${fn}"(${named.join(', ')}) as r`, values));
      const r = rows.rows[0]?.r;
      return r === undefined || r === null || r === '' ? send(res, 204) : send(res, 200, r);
    }
    const table = segs[0];
    if (!columns.has(table)) throw Object.assign(new Error(`relation public.${table} does not exist`), { code: '42P01', status: 404 });
    const params = [...url.searchParams.entries()];
    const prefer = req.headers.prefer ?? '';
    const returning = /return=representation/.test(prefer) ? 'returning *' : '';

    if (req.method === 'GET' || req.method === 'HEAD') {
      const sel = (url.searchParams.get('select') ?? '*').split(',').map((c) => (c === '*' ? '*' : ident(table, c.trim()))).join(', ');
      const where = whereClause(table, params, values);
      const order = url.searchParams.get('order')
        ? `order by ${url.searchParams.get('order').split(',').map((o) => { const [c, dir] = o.split('.'); return `${ident(table, c)} ${dir === 'desc' ? 'desc' : 'asc'}`; }).join(', ')}`
        : '';
      const limit = url.searchParams.get('limit') ? `limit ${Number(url.searchParams.get('limit'))}` : '';
      const offset = url.searchParams.get('offset') ? `offset ${Number(url.searchParams.get('offset'))}` : '';
      const r = await asRole(user, (c) => c.query(`select ${sel} from public."${table}" ${where} ${order} ${limit} ${offset}`, values));
      return sendRows(req, res, 200, r.rows, { 'Content-Range': `0-${Math.max(r.rows.length - 1, 0)}/*` });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const rows = Array.isArray(body) ? body : [body];
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
      cols.forEach((c) => ident(table, c));
      values.push(JSON.stringify(rows));
      const colList = cols.map((c) => `"${c}"`).join(', ');
      let conflict = '';
      const resolution = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
      if (resolution) {
        const target = (url.searchParams.get('on_conflict') ?? (pkeys.get(table) ?? ['id']).join(',')).split(',').map((c) => ident(table, c.trim()));
        const updatable = cols.filter((c) => !target.includes(`"${c}"`));
        conflict = resolution === 'ignore' || updatable.length === 0
          ? `on conflict (${target.join(', ')}) do nothing`
          : `on conflict (${target.join(', ')}) do update set ${updatable.map((c) => `"${c}" = excluded."${c}"`).join(', ')}`;
      }
      const r = await asRole(user, (c) => c.query(`insert into public."${table}" (${colList}) select ${colList} from json_populate_recordset(null::public."${table}", $1::json) ${conflict} ${returning}`, values));
      return returning ? sendRows(req, res, 201, r.rows) : send(res, 201);
    }

    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const cols = Object.keys(body);
      cols.forEach((c) => ident(table, c));
      values.push(JSON.stringify(body));
      const where = whereClause(table, params, values);
      const r = await asRole(user, (c) =>
        c.query(`update public."${table}" t set ${cols.map((c) => `"${c}" = s."${c}"`).join(', ')} from json_populate_record(null::public."${table}", $1::json) s ${where.replace(/"(\w+)"/g, 't."$1"')} ${returning ? 'returning t.*' : ''}`, values),
      );
      return returning ? sendRows(req, res, 200, r.rows) : send(res, 204);
    }

    if (req.method === 'DELETE') {
      const where = whereClause(table, params, values);
      const r = await asRole(user, (c) => c.query(`delete from public."${table}" ${where} ${returning}`, values));
      return returning ? sendRows(req, res, 200, r.rows) : send(res, 204);
    }
    return send(res, 405, { message: 'method not allowed' });
  } catch (e) {
    const [status, body] = pgError(e, !user);
    return send(res, status, body);
  }
}

function makeConfirmLink(u, redirectTo) {
  const code = crypto.randomUUID();
  pkceCodes.set(code, u.id);
  confirmCodes.add(code);
  const redirect = redirectTo ?? 'http://localhost:3000/auth/confirm';
  lastConfirm.set(u.email, `${redirect}${redirect.includes('?') ? '&' : '?'}code=${code}`);
}
const confirmCodes = new Set();

async function handleAuth(req, res, url) {
  const p = url.pathname.replace(/^\/auth\/v1/, '');
  const grant = url.searchParams.get('grant_type');
  if (p === '/signup' && req.method === 'POST') {
    const { email, password, data: meta } = await readBody(req);
    const key = String(email).toLowerCase();
    if (users.has(key)) return send(res, 422, { code: 'user_already_exists', msg: 'User already registered' });
    if (!password || password.length < 6) return send(res, 422, { code: 'weak_password', msg: 'Password should be at least 6 characters.' });
    const created = new Date().toISOString();
    const u = { id: crypto.randomUUID(), email: key, password, created, confirmed: CONFIRM_EMAIL ? null : created, meta: meta && typeof meta === 'object' ? meta : {} };
    users.set(key, u);
    await pool.query('insert into auth.users (id, email) values ($1, $2)', [u.id, u.email]);
    if (!CONFIRM_EMAIL) return send(res, 200, session(u)); // behaves like "Confirm email" disabled
    makeConfirmLink(u, url.searchParams.get('redirect_to'));
    return send(res, 200, userJson(u)); // like Supabase: a user, no session, until the email is confirmed
  }
  if (p === '/resend' && req.method === 'POST') {
    const body = await readBody(req);
    const u = users.get(String(body.email).toLowerCase());
    if (u && !u.confirmed) makeConfirmLink(u, url.searchParams.get('redirect_to'));
    return send(res, 200, {});
  }
  if (p === '/token' && req.method === 'POST') {
    const body = await readBody(req);
    let u = null;
    if (grant === 'password') {
      u = users.get(String(body.email).toLowerCase());
      if (!u || u.password !== body.password) return send(res, 400, { code: 'invalid_credentials', msg: 'Invalid login credentials', error_description: 'Invalid login credentials' });
      if (!u.confirmed) return send(res, 400, { code: 'email_not_confirmed', msg: 'Email not confirmed', error_description: 'Email not confirmed' });
      u.lastSignIn = new Date().toISOString();
    } else if (grant === 'refresh_token') {
      u = userById(refreshTokens.get(body.refresh_token));
      if (!u) return send(res, 400, { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
    } else if (grant === 'pkce') {
      u = userById(pkceCodes.get(body.auth_code));
      pkceCodes.delete(body.auth_code);
      if (u && confirmCodes.delete(body.auth_code)) u.confirmed = new Date().toISOString();
      if (!u) return send(res, 400, { code: 'flow_state_not_found', msg: 'invalid flow state' });
    }
    return u ? send(res, 200, session(u)) : send(res, 400, { msg: 'unsupported grant' });
  }
  if (p === '/user' && req.method === 'GET') {
    const u = bearerUser(req);
    return u ? send(res, 200, userJson(u)) : send(res, 401, { code: 'bad_jwt', msg: 'invalid JWT' });
  }
  if (p === '/user' && req.method === 'PUT') {
    const u = bearerUser(req);
    if (!u) return send(res, 401, { code: 'bad_jwt', msg: 'invalid JWT' });
    const body = await readBody(req);
    if (body.password) u.password = body.password;
    if (body.email) u.pendingEmail = String(body.email).toLowerCase();
    return send(res, 200, { ...userJson(u), new_email: u.pendingEmail ?? undefined });
  }
  if (p === '/logout') return send(res, 204);
  if (p === '/recover' && req.method === 'POST') {
    const body = await readBody(req);
    const u = users.get(String(body.email).toLowerCase());
    if (u) {
      const code = crypto.randomUUID();
      pkceCodes.set(code, u.id);
      const redirect = url.searchParams.get('redirect_to') ?? 'http://localhost:3000/auth/confirm';
      lastRecovery.set(u.email, `${redirect}${redirect.includes('?') ? '&' : '?'}code=${code}`);
    }
    return send(res, 200, {});
  }
  return send(res, 404, { msg: `mock: ${req.method} ${p} not implemented` });
}

// ---------- storage (in-memory bytes; the storage.objects row and its RLS policies decide access) ----------
const files = new Map(); // `${bucket}/${name}` → { bytes, type }
async function readRaw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}
async function handleStorage(req, res, url) {
  const user = bearerUser(req);
  const p = decodeURIComponent(url.pathname.replace(/^\/storage\/v1\//, ''));
  try {
    let m;
    if ((m = /^object\/list\/([^/]+)$/.exec(p)) && req.method === 'POST') {
      const body = await readBody(req);
      const prefix = String(body.prefix ?? '').replace(/\/$/, '');
      const r = await asRole(user, (c) => c.query(`select id, name, created_at from storage.objects where bucket_id = $1 and name like $2 order by name limit $3 offset $4`, [m[1], `${prefix}/%`, Number(body.limit ?? 100), Number(body.offset ?? 0)]));
      return send(res, 200, r.rows.map((o) => ({ id: o.id, name: o.name.slice(prefix.length + 1), created_at: o.created_at, updated_at: o.created_at, metadata: {} })));
    }
    if ((m = /^object\/sign\/([^/]+)\/(.+)$/.exec(p)) && req.method === 'POST') {
      const r = await asRole(user, (c) => c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [m[1], m[2]]));
      if (!r.rows.length) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      return send(res, 200, { signedURL: `/object/sign/${m[1]}/${m[2]}?token=mock` });
    }
    if ((m = /^object\/([^/]+)$/.exec(p)) && req.method === 'DELETE') {
      const body = await readBody(req);
      const names = (body.prefixes ?? []).map(String);
      const r = await asRole(user, (c) => c.query('delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning id, name', [m[1], names]));
      for (const o of r.rows) files.delete(`${m[1]}/${o.name}`);
      return send(res, 200, r.rows);
    }
    if ((m = /^object\/([^/]+)\/(.+)$/.exec(p)) && (req.method === 'POST' || req.method === 'PUT')) {
      const bytes = await readRaw(req);
      const bucket = (await pool.query('select file_size_limit, allowed_mime_types from storage.buckets where id = $1', [m[1]])).rows[0];
      const type = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0];
      if (!bucket) return send(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      if (bucket.file_size_limit && bytes.length > Number(bucket.file_size_limit)) return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
      if (bucket.allowed_mime_types && !bucket.allowed_mime_types.includes(type)) return send(res, 415, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` });
      const r = await asRole(user, (c) => c.query('insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) returning id', [m[1], m[2], user?.id ?? null]));
      files.set(`${m[1]}/${m[2]}`, { bytes, type });
      return send(res, 200, { Id: r.rows[0].id, Key: `${m[1]}/${m[2]}` });
    }
    return send(res, 404, { msg: `mock: ${req.method} ${p} not implemented` });
  } catch (e) {
    const [status, body] = pgError(e, !user);
    return send(res, status === 403 || status === 401 ? 400 : status, { statusCode: String(status), error: 'Unauthorized', message: body.message });
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD',
        'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }
    try {
      if (url.pathname.startsWith('/rest/v1/')) return await handleRest(req, res, url);
      if (url.pathname.startsWith('/auth/v1/')) return await handleAuth(req, res, url);
      if (url.pathname.startsWith('/storage/v1/')) return await handleStorage(req, res, url);
      if (url.pathname === '/__mock/confirm-link') return send(res, 200, { link: lastConfirm.get(url.searchParams.get('email') ?? '') ?? null });
      if (url.pathname === '/__mock/recovery-link') return send(res, 200, { link: lastRecovery.get(url.searchParams.get('email') ?? '') ?? null });
      return send(res, 404, { msg: 'not found' });
    } catch (e) {
      return send(res, 500, { message: e.message });
    }
  })
  .listen(PORT, () => console.warn(`mock supabase on http://localhost:${PORT} (dev/test only)`));
