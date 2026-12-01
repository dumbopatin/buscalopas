// test-supabase-sql.js — Prueba la migración de seguridad (supabase-seguridad.sql)
// en un PostgreSQL REAL local (PGlite, Postgres compilado a WASM): no toca la
// base de datos de producción.
//
// Simula lo que hace Supabase (roles anon/authenticated, permisos por defecto
// en public, esquema extensions, publicación de realtime), carga el esquema de
// siempre (supabase.sql) con datos de ejemplo, aplica la migración DOS veces
// (es idempotente) y comprueba, como la clave pública "anon":
//   - que ya NO se puede hacer nada de lo que antes era un agujero;
//   - que el juego legítimo (funciones bl_*) sigue funcionando;
//   - y al final, que el rollback deja todo como estaba.
//
// Uso:  cd dev && npm run test-sql
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sha = (name, pass) => crypto.createHash('sha256').update(`buscalopas::${name}::${pass}`).digest('hex');
const H = {
    ana: sha('ana', 'ana-secreta'),
    bob: sha('bob', 'bob-secreto'),
    carl: sha('carl', 'carl-secreto'),
    lucifer: sha('Lucifer', 'otra-clave-buena')
};

let passed = 0, failed = 0;
const failures = [];
async function check(name, fn) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; failures.push(name + ': ' + e.message); console.log(`  ❌ ${name} — ${e.message}`); }
}
function assert(c, m) { if (!c) throw new Error(m || 'falló'); }

(async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
    const db = new PGlite({ extensions: { pgcrypto } });

    // --- Entorno tipo Supabase ---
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

    // --- Datos como en producción (contraseñas = hash SHA-256 en claro) ---
    await db.query(`insert into scores (name, score, total, pass, stats) values
        ('ana', 100, 500, $1, '{"games":3}'), ('bob', 50, 50, $2, '{}'),
        ('carl', 10, 10, $3, '{}'), ('Lucifer', 0, 0, $4, '{}'),
        ('invitado', 41, 41, null, '{"games":1}')`, [H.ana, H.bob, H.carl, H.lucifer]);
    await db.exec(`
        insert into chat_messages (user_from, user_to, text, created_at) values
            ('ana', 'bob', 'secreto de ana para bob', 1000),
            ('bob', 'ana', 'respuesta privada', 2000),
            ('Lucifer', '__avisos_lucifer__', 'aviso para todos', 3000);
        insert into friendships (user_a, user_b) values ('ana', 'bob');
        insert into friend_requests (from_name, to_name) values ('carl', 'ana');
        insert into suggestions (username, note) values ('bob', 'sugerencia privada');
        insert into notes (username, note) values ('ana', 'nota privada');
    `);

    // Antes de la migración, como anon todo está abierto (el agujero):
    await db.exec('set role anon');
    const leak = await db.query(`select pass from scores where name = 'ana'`);
    await db.exec('reset role');
    console.log(`(antes de migrar, anon leía el hash de ana: ${leak.rows[0].pass.slice(0, 12)}…)`);

    const MIG = fs.readFileSync(path.join(__dirname, 'supabase-seguridad.sql'), 'utf8');
    await db.exec(MIG);
    await db.exec(MIG); // idempotente

    // Helpers: ejecutar como anon y esperar éxito o error.
    const asAnon = async (sql, params) => {
        await db.exec('set role anon');
        try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
    };
    const denied = async (sql, params, re = /permission denied|auth|violates row-level|new row/i) => {
        let err = null;
        try { await asAnon(sql, params); } catch (e) { err = e; }
        assert(err, `debía fallar y funcionó: ${sql}`);
        assert(re.test(err.message), `error inesperado: ${err.message}`);
    };

    console.log('— AGUJEROS CERRADOS (como anon) —');
    await check('No se puede leer la columna pass', () => denied(`select pass from scores`));
    await check('No se puede leer scores con select *', () => denied(`select * from scores`));
    await check('No se puede cambiar dinero/contraseña con UPDATE', () => denied(`update scores set score = 999999, pass = 'x' where name = 'ana'`));
    await check('No se pueden crear filas con INSERT', () => denied(`insert into scores (name, score) values ('hacker', 5)`));
    await check('No se pueden borrar jugadores', () => denied(`delete from scores where name = 'ana'`));
    await check('Los chats privados NO se ven con SELECT', async () => {
        const r = await asAnon(`select text from chat_messages`);
        assert(r.rows.length === 1 && r.rows[0].text === 'aviso para todos', `visibles: ${JSON.stringify(r.rows)}`);
    });
    await check('No se puede escribir en el chat directamente', () => denied(`insert into chat_messages (user_from, user_to, text) values ('ana', 'bob', 'suplantado')`));
    await check('No se puede escribir como Lucifer directamente', () => denied(`insert into chat_messages (user_from, user_to, text) values ('Lucifer', '__avisos_lucifer__', 'falso')`));
    await check('No se pueden borrar amistades', () => denied(`delete from friendships`));
    await check('No se pueden crear amistades ni solicitudes a mano', () => denied(`insert into friend_requests (from_name, to_name) values ('bob', 'carl')`));
    await check('Las sugerencias no se pueden leer', () => denied(`select * from suggestions`));
    await check('Las notas están cerradas', () => denied(`select * from notes`));
    await check('La copia de contraseñas no es accesible', () => denied(`select * from scores_pass_backup`));
    await check('Las funciones internas no se pueden llamar', () => denied(`select bl_auth_ok('ana', 'x')`));
    await check('Las contraseñas quedan en bcrypt (y la copia guarda las de antes)', async () => {
        const r = await db.query(`select s.pass as now, b.pass as before from scores s join scores_pass_backup b using (name) where name = 'ana'`);
        assert(r.rows[0].now.startsWith('$2'), 'no está en bcrypt');
        assert(r.rows[0].before === H.ana, 'la copia no coincide');
    });

    console.log('— EL JUEGO SIGUE FUNCIONANDO —');
    await check('Ranking y perfiles: columnas públicas + has_pass', async () => {
        const r = await asAnon(`select name, score, total, stats, has_pass from scores order by total desc`);
        const ana = r.rows.find(x => x.name === 'ana');
        assert(ana && ana.has_pass === true && ana.total === 500, JSON.stringify(ana));
        assert(r.rows.find(x => x.name === 'invitado').has_pass === false, 'invitado con has_pass');
    });
    await check('Login: contraseña buena sí, mala no', async () => {
        const ok = await asAnon(`select bl_check_login('ana', $1) as ok`, [H.ana]);
        const ko = await asAnon(`select bl_check_login('ana', $1) as ok`, [H.bob]);
        assert(ok.rows[0].ok === true && ko.rows[0].ok === false, 'login incorrecto');
    });
    await check('Guardar partida: con contraseña sí, sin ella no', async () => {
        await denied(`select bl_save_player('ana', $1, 999999)`, [H.bob]);
        await asAnon(`select bl_save_player('ana', $1, 120, 520, '{"games":4}'::jsonb)`, [H.ana]);
        const r = await db.query(`select score, total, stats from scores where name = 'ana'`);
        assert(r.rows[0].score === 120 && r.rows[0].total === 520 && r.rows[0].stats.games === 4, JSON.stringify(r.rows[0]));
    });
    await check('El total nunca baja', async () => {
        await asAnon(`select bl_save_player('ana', $1, 5, 1)`, [H.ana]);
        const r = await db.query(`select score, total from scores where name = 'ana'`);
        assert(r.rows[0].score === 5 && r.rows[0].total === 520, JSON.stringify(r.rows[0]));
    });
    await check('Invitados (sin contraseña) siguen guardando y se crean solos', async () => {
        await asAnon(`select bl_save_player('invitado', null, 60, 60)`);
        await asAnon(`select bl_save_player('nuevo_lopero', null, 7, 7, '{"games":1}'::jsonb)`);
        const r = await db.query(`select name, score from scores where name in ('invitado', 'nuevo_lopero') order by name`);
        assert(r.rows.length === 2 && r.rows[0].score === 60 && r.rows[1].score === 7, JSON.stringify(r.rows));
    });
    await check('No se puede crear "ANA" (mismo nombre con otras mayúsculas)', () =>
        denied(`select bl_save_player('ANA', null, 1)`, [], /nombre en uso/));
    await check('Valores absurdos rechazados', async () => {
        await denied(`select bl_save_player('invitado', null, -5)`, [], /rango/);
        await denied(`select bl_save_player('__avisos_lucifer__', null, 1)`, [], /reservado/);
    });
    await check('Cambiar contraseña exige la actual', async () => {
        const nueva = sha('bob', 'bob-nueva');
        await denied(`select bl_set_password('bob', $1, $2)`, [nueva, H.ana]);
        await asAnon(`select bl_set_password('bob', $1, $2)`, [nueva, H.bob]);
        const r = await asAnon(`select bl_check_login('bob', $1) as ok`, [nueva]);
        assert(r.rows[0].ok === true, 'la nueva no vale');
        H.bob = nueva;
    });
    await check('Registro: invitado sin contraseña puede ponérsela', async () => {
        const h = sha('invitado', 'mi-clave');
        await asAnon(`select bl_set_password('invitado', $1)`, [h]);
        const r = await asAnon(`select bl_check_login('invitado', $1) as ok`, [h]);
        assert(r.rows[0].ok === true, 'no quedó registrada');
        await denied(`select bl_save_player('invitado', null, 999)`); // ya no es de cualquiera
    });
    await check('Chat privado: solo sus participantes lo leen', async () => {
        const mine = await asAnon(`select * from bl_chat_fetch('bob', $1, 'ana')`, [H.bob]);
        assert(mine.rows.length === 2 && mine.rows[0].text === 'secreto de ana para bob', JSON.stringify(mine.rows));
        const other = await asAnon(`select * from bl_chat_fetch('carl', $1, 'ana')`, [H.carl]);
        assert(other.rows.length === 0, 'carl ve mensajes ajenos');
        await denied(`select * from bl_chat_fetch('bob', $1, 'ana')`, [H.carl]);
    });
    await check('Enviar mensaje: con contraseña, con ping de realtime y sin flood', async () => {
        const r = await asAnon(`select bl_chat_send('carl', $1, 'ana', '  hola ana  ') as ts`, [H.carl]);
        assert(Number(r.rows[0].ts) > 0, 'sin timestamp');
        const m = await db.query(`select text from chat_messages where user_from = 'carl'`);
        assert(m.rows[0].text === 'hola ana', 'no recortó espacios');
        const p = await asAnon(`select user_to, user_from from chat_pings`);
        assert(p.rows.some(x => x.user_to === 'ana' && x.user_from === 'carl'), 'sin ping');
        assert(!Object.keys(p.rows[0]).includes('text'), 'el ping lleva texto');
        await denied(`select bl_chat_send('carl', $1, 'ana', 'otra vez')`, [H.carl], /despacio/);
        await denied(`select bl_chat_send('carl', $1, 'ana', 'suplantado')`, [H.ana]);
        await denied(`select bl_chat_send('carl', $1, 'nadie_existe', 'x')`, [H.carl], /destinatario/);
    });
    await check('Avisos a todos: solo Lucifer', async () => {
        await denied(`select bl_chat_send('ana', $1, '__avisos_lucifer__', 'falso')`, [H.ana]);
        await asAnon(`select bl_chat_send('Lucifer', $1, '__avisos_lucifer__', 'aviso real')`, [H.lucifer]);
        const r = await asAnon(`select text from chat_messages where user_to = '__avisos_lucifer__' order by created_at`);
        assert(r.rows.length === 2 && r.rows[1].text === 'aviso real', JSON.stringify(r.rows));
    });
    await check('Amistades: pedir, aceptar, quitar (y no aceptar lo que nadie pidió)', async () => {
        await denied(`select bl_friend_action('carl', $1, 'accept', 'bob')`, [H.carl], /solicitud/);
        await asAnon(`select bl_friend_action('ana', $1, 'accept', 'carl')`, [H.ana]);
        await asAnon(`select bl_friend_action('bob', $1, 'request', 'carl')`, [H.bob]);
        await denied(`select bl_friend_action('bob', $1, 'remove', 'ana')`, [H.carl]);
        await asAnon(`select bl_friend_action('bob', $1, 'remove', 'ana')`, [H.bob]);
        const f = await asAnon(`select user_a, user_b from friendships order by 1, 2`);
        const q = await asAnon(`select from_name, to_name from friend_requests`);
        assert(JSON.stringify(f.rows) === JSON.stringify([{ user_a: 'ana', user_b: 'carl' }]), JSON.stringify(f.rows));
        assert(JSON.stringify(q.rows) === JSON.stringify([{ from_name: 'bob', to_name: 'carl' }]), JSON.stringify(q.rows));
    });
    await check('Pedir amistad a quien ya te la pidió = amigos directamente', async () => {
        await asAnon(`select bl_friend_action('carl', $1, 'request', 'bob')`, [H.carl]);
        const f = await asAnon(`select 1 from friendships where user_a = 'bob' and user_b = 'carl'`);
        assert(f.rows.length === 1, 'no se hicieron amigos');
    });
    await check('Sugerencias: cualquiera envía, solo Lucifer lee', async () => {
        await asAnon(`insert into suggestions (username, note) values ('anónimo', 'más niveles')`);
        await denied(`select * from bl_suggestions_list('ana', $1)`, [H.ana]);
        const r = await asAnon(`select * from bl_suggestions_list('Lucifer', $1)`, [H.lucifer]);
        assert(r.rows.length === 2, `sugerencias: ${r.rows.length}`);
        await denied(`insert into suggestions (username, note) values ('x', '')`);
    });
    await check('Registro desde invitado: se mudan sus datos y el invitado queda a cero', async () => {
        await asAnon(`select bl_save_player('guest2', null, 33, 33, '{"games":2}'::jsonb)`);
        await db.exec(`insert into chat_messages (user_from, user_to, text, created_at) values ('guest2', 'ana', 'viejo', 5)`);
        const h = sha('dani', 'dani-clave');
        await asAnon(`select bl_set_password('dani', $1)`, [h]);
        await denied(`select bl_transfer_guest('ana', 'dani', $1)`, [h]); // ana tiene contraseña
        await asAnon(`select bl_transfer_guest('guest2', 'dani', $1)`, [h]);
        const g = await db.query(`select score, stats from scores where name = 'guest2'`);
        const c = await db.query(`select user_from from chat_messages where text = 'viejo'`);
        assert(g.rows[0].score === 0 && JSON.stringify(g.rows[0].stats) === '{}', JSON.stringify(g.rows[0]));
        assert(c.rows[0].user_from === 'dani', 'el chat no se movió');
    });

    await check('Re-ejecutar supabase.sql NO vuelve a abrir los chats', async () => {
        await db.exec(fs.readFileSync(path.join(__dirname, 'supabase.sql'), 'utf8'));
        const r = await asAnon(`select text from chat_messages where user_to <> '__avisos_lucifer__'`);
        assert(r.rows.length === 0, `se ven ${r.rows.length} mensajes privados`);
        await denied(`select pass from scores`);
        await denied(`update scores set score = 1 where name = 'ana'`);
    });

    console.log('— ROLLBACK —');
    await check('El rollback deja los permisos y contraseñas como antes', async () => {
        await db.exec(fs.readFileSync(path.join(__dirname, 'supabase-seguridad-rollback.sql'), 'utf8'));
        const r = await asAnon(`select pass from scores where name = 'ana'`);
        assert(r.rows[0].pass === H.ana, 'la contraseña de ana no volvió');
        await asAnon(`update scores set score = 1 where name = 'carl'`);
        const fn = await db.query(`select count(*)::int as n from pg_proc where proname like 'bl\\_%'`);
        assert(fn.rows[0].n === 0, `quedan ${fn.rows[0].n} funciones`);
    });
    await check('Y se puede volver a aplicar el blindaje después del rollback', async () => {
        await db.exec(MIG);
        await denied(`select pass from scores`);
        const ok = await asAnon(`select bl_check_login('ana', $1) as ok`, [H.ana]);
        assert(ok.rows[0].ok === true, 'login tras reaplicar');
    });

    console.log(`\n=== ${passed} aprobados, ${failed} fallidos ===`);
    if (failed) { failures.forEach(f => console.log('  - ' + f)); process.exit(1); }
})().catch(e => { console.error('Fatal:', e); process.exit(1); });
