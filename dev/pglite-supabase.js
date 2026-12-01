// pglite-supabase.js — Un "Supabase de mentira" para tests, 100% local:
//   - createDb(): PostgreSQL real (PGlite/WASM) preparado como Supabase
//     (roles anon/authenticated, permisos por defecto, esquema extensions con
//     pgcrypto, publicación de realtime) + dev/supabase.sql (+ la migración
//     de seguridad si se pide).
//   - restHandler(db): responde como PostgREST (/rest/v1/<tabla> y /rest/v1/rpc/<fn>)
//     ejecutando TODO como el rol "anon" (así se aplican RLS y permisos reales).
//     Implementa solo lo que usa el juego: select con eq/ilike/order/limit,
//     insert y llamadas rpc.
// Se usa desde test-supabase-e2e.js con page.route() de Playwright: el juego
// cree que habla con Supabase y en realidad nada sale del PC.
const fs = require('fs');
const path = require('path');

async function createDb({ secure = true } = {}) {
    const { PGlite } = await import('@electric-sql/pglite');
    const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(`
        create role anon nologin;
        create role authenticated nologin;
        grant usage on schema public to anon, authenticated;
        alter default privileges in schema public grant all on tables to anon, authenticated;
        alter default privileges in schema public grant all on functions to anon, authenticated;
        alter default privileges in schema public grant all on sequences to anon, authenticated;
        create schema extensions;
        grant usage on schema extensions to anon, authenticated;
        create extension pgcrypto with schema extensions;
        create publication supabase_realtime;
    `);
    await db.exec(fs.readFileSync(path.join(__dirname, 'supabase.sql'), 'utf8'));
    if (secure) await db.exec(fs.readFileSync(path.join(__dirname, 'supabase-seguridad.sql'), 'utf8'));
    return db;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const json = v => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x));

function pgError(e) {
    return { code: e.code || 'XX000', message: e.message, details: e.detail || null, hint: e.hint || null };
}

function statusFor(code) {
    if (code === '28000') return 403;
    if (code === '42501') return 401;
    if (code === '42883' || code === 'PGRST202') return 404;
    return 400;
}

// Ejecuta fn(tx) como anon dentro de una transacción (serializa las peticiones).
function asAnon(db, fn) {
    return db.transaction(async tx => {
        await tx.exec('set local role anon');
        return fn(tx);
    });
}

const fnCache = new Map();
async function fnInfo(db, name) {
    if (fnCache.has(name)) return fnCache.get(name);
    const r = await db.query(
        `select proretset, proargnames, array(select format_type(t, null) from unnest(proargtypes) t) as types
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and proname = $1`, [name]);
    const info = r.rows[0] || null;
    fnCache.set(name, info);
    return info;
}

async function handleSelect(db, table, params, accept, head) {
    const cols = (params.get('select') || '*').split(',').map(s => s.trim()).filter(Boolean);
    for (const c of cols) if (c !== '*' && !IDENT.test(c)) throw { code: 'PGRST100', message: 'columna no soportada: ' + c };
    const where = [];
    const values = [];
    let order = '';
    let limit = '';
    for (const [k, v] of params) {
        if (k === 'select') continue;
        if (k === 'order') {
            const [col, dir] = v.split('.');
            if (!IDENT.test(col)) throw { code: 'PGRST100', message: 'order no soportado' };
            order = ` order by ${col} ${dir === 'desc' ? 'desc' : 'asc'}`;
            continue;
        }
        if (k === 'limit') { limit = ` limit ${parseInt(v, 10) || 0}`; continue; }
        if (k === 'offset') continue;
        if (!IDENT.test(k)) throw { code: 'PGRST100', message: 'filtro no soportado: ' + k };
        const dot = v.indexOf('.');
        const op = v.slice(0, dot);
        const val = v.slice(dot + 1);
        values.push(op === 'ilike' || op === 'like' ? val.replace(/\*/g, '%') : val);
        const ph = `$${values.length}`;
        if (op === 'eq') where.push(`${k}::text = ${ph}`);
        else if (op === 'neq') where.push(`${k}::text <> ${ph}`);
        else if (op === 'ilike') where.push(`${k} ilike ${ph}`);
        else if (op === 'like') where.push(`${k} like ${ph}`);
        else throw { code: 'PGRST100', message: 'operador no soportado: ' + op };
    }
    const sql = `select ${cols.join(', ')} from ${table}${where.length ? ' where ' + where.join(' and ') : ''}${order}${limit}`;
    const r = await asAnon(db, tx => tx.query(sql, values));
    if (head) return { status: 200, body: '' };
    if (/vnd\.pgrst\.object\+json/.test(accept || '')) {
        if (r.rows.length !== 1) {
            return { status: 406, body: json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `${r.rows.length} rows`, hint: null }) };
        }
        return { status: 200, body: json(r.rows[0]) };
    }
    return { status: 200, body: json(r.rows) };
}

async function handleInsert(db, table, body, prefer) {
    const rows = Array.isArray(body) ? body : [body];
    for (const row of rows) {
        const keys = Object.keys(row);
        for (const k of keys) if (!IDENT.test(k)) throw { code: 'PGRST100', message: 'columna no válida' };
        const sql = `insert into ${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`;
        await asAnon(db, tx => tx.query(sql, keys.map(k => (row[k] !== null && typeof row[k] === 'object') ? JSON.stringify(row[k]) : row[k])));
    }
    return { status: 201, body: /return=representation/.test(prefer || '') ? json(rows) : '' };
}

async function handleRpc(db, fn, args) {
    if (!IDENT.test(fn)) throw { code: 'PGRST202', message: 'función no válida' };
    const info = await fnInfo(db, fn);
    if (!info) throw { code: 'PGRST202', message: `Could not find the function public.${fn}` };
    const names = info.proargnames || [];
    const parts = [];
    const values = [];
    for (const [k, v] of Object.entries(args || {})) {
        const i = names.indexOf(k);
        if (i < 0) throw { code: 'PGRST202', message: `argumento desconocido ${k} para ${fn}` };
        values.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
        parts.push(`${k} => $${values.length}::${info.types[i]}`);
    }
    const call = `${fn}(${parts.join(', ')})`;
    const r = await asAnon(db, tx => tx.query(info.proretset ? `select * from ${call}` : `select ${call} as v`, values));
    return { status: 200, body: json(info.proretset ? r.rows : (r.rows[0] ? r.rows[0].v : null)) };
}

// Núcleo común: recibe una petición "cruda" y devuelve { status, body }.
async function handleRest(db, { method, url, headers = {}, body = '' }, log) {
    const u = new URL(url);
    const m = u.pathname.match(/^\/rest\/v1\/(rpc\/)?([a-z_]+)$/);
    let res;
    if (!m) {
        res = { status: 404, body: json({ message: 'no soportado' }) };
    } else {
        try {
            if (m[1]) {
                res = await handleRpc(db, m[2], body ? JSON.parse(body) : {});
            } else if (method === 'GET' || method === 'HEAD') {
                res = await handleSelect(db, m[2], u.searchParams, headers['accept'], method === 'HEAD');
            } else if (method === 'POST') {
                res = await handleInsert(db, m[2], JSON.parse(body || '{}'), headers['prefer']);
            } else {
                // UPDATE/DELETE directos: el juego ya no los usa.
                throw { code: 'PGRST100', message: `método ${method} no soportado por el emulador` };
            }
        } catch (e) {
            const err = pgError(e);
            res = { status: statusFor(err.code), body: json(err) };
        }
    }
    if (log) log.push(`${method} ${u.pathname}${u.search} -> ${res.status}`);
    return res;
}

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
    'access-control-expose-headers': 'content-range'
};

// Handler para page.route()/context.route() de Playwright.
function restHandler(db, log) {
    return async route => {
        const req = route.request();
        const headers = { 'content-type': 'application/json', ...CORS };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const res = await handleRest(db, { method: req.method(), url: req.url(), headers: req.headers(), body: req.postData() || '' }, log);
        return route.fulfill({ status: res.status, headers, body: res.body });
    };
}

// Lo mismo para un servidor http de Node (modo de prueba manual).
async function nodeRestHandler(db, req, res, log) {
    const headers = { 'content-type': 'application/json', ...CORS };
    if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
    let body = '';
    for await (const chunk of req) body += chunk;
    const r = await handleRest(db, { method: req.method, url: 'http://local' + req.url, headers: req.headers, body }, log);
    res.writeHead(r.status, headers);
    res.end(req.method === 'HEAD' ? '' : r.body);
}

module.exports = { createDb, restHandler, nodeRestHandler, handleRest, asAnon };
