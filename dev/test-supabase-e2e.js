// test-supabase-e2e.js — El JUEGO REAL (Chromium) contra un Supabase local con
// el blindaje aplicado (PGlite + emulador de PostgREST, ver pglite-supabase.js).
// Comprueba que login, guardar partida, chat, amigos, registro, avisos de
// Lucifer y sugerencias siguen funcionando con los permisos nuevos, y que desde
// el navegador ya no se puede atacar la base de datos.
// NADA sale del PC: todo lo que va a *.supabase.co se intercepta (también el
// websocket de tiempo real, que se cierra: el juego tira de su respaldo).
//
// Uso:  cd dev && npm run test-e2e
const { chromium } = require('playwright');
const crypto = require('crypto');
const { createDb, restHandler } = require('./pglite-supabase');
const { ensureServer } = require('./lanzador-comun');

const PORT = 3966;
const BASE = `http://localhost:${PORT}/`;
const sha = (n, p) => crypto.createHash('sha256').update(`buscalopas::${n}::${p}`).digest('hex');
const PASS = { ana: 'ana-secreta', bob: 'bob-secreto', carl: 'carl-secreto', Lucifer: 'clave-de-lucifer' };

let passed = 0, failed = 0;
const failures = [];
async function check(name, fn) {
    try { await fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (e) { failed++; failures.push(`${name}: ${e.message}`); console.log(`  ❌ ${name} — ${e.message.split('\n')[0]}`); }
}
function assert(c, m) { if (!c) throw new Error(m || 'falló'); }

(async () => {
    const db = await createDb({ secure: false });
    // Datos "de producción" (hash SHA-256 en claro) y DESPUÉS la migración,
    // igual que pasará en Supabase.
    await db.query(`insert into scores (name, score, total, pass, stats) values
        ('ana', 100, 500, $1, '{"games":3,"wins":1}'), ('bob', 50, 50, $2, '{}'),
        ('carl', 10, 10, $3, '{}'), ('Lucifer', 0, 0, $4, '{}'),
        ('invitado', 41, 41, null, '{"games":1}')`,
    [sha('ana', PASS.ana), sha('bob', PASS.bob), sha('carl', PASS.carl), sha('Lucifer', PASS.Lucifer)]);
    await db.exec(`insert into friendships (user_a, user_b) values ('ana', 'bob');`);
    await db.exec(require('fs').readFileSync(require('path').join(__dirname, 'supabase-seguridad.sql'), 'utf8'));

    const server = await ensureServer(PORT);
    const browser = await chromium.launch();
    const log = [];
    const escaped = [];

    async function newPage({ user, loggedIn = false, withHash = true, viewport } = {}) {
        const ctx = await browser.newContext({ viewport: viewport || { width: 1366, height: 768 } });
        await ctx.routeWebSocket(/supabase\.co/, ws => ws.close());
        await ctx.route(/supabase\.co/, restHandler(db, log));
        await ctx.route('**cdn.jsdelivr.net**', r => r.abort());
        await ctx.route('**/api/**', r => r.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
        ctx.on('request', r => { if (/supabase\.co/.test(r.url()) && !/\/rest\/v1\//.test(r.url())) escaped.push(r.url()); });
        if (user) {
            await ctx.addInitScript(({ name, logged, hash }) => {
                // Solo en la página principal: el juego abre un iframe oculto
                // (guardar contraseña) y aquí se volvería a pisar el usuario.
                if (window.top !== window) return;
                localStorage.setItem('buscalopas_username', name);
                if (logged) localStorage.setItem('buscalopas_loggedin', '1');
                if (hash) localStorage.setItem('buscalopas_passhash_' + name.toLowerCase(), hash);
                localStorage.setItem('buscalopas_volume', '0');
            }, { name: user, logged: loggedIn, hash: withHash && PASS[user] ? sha(user, PASS[user]) : null });
        }
        const page = await ctx.newPage();
        page.on('dialog', d => d.accept().catch(() => {}));
        await page.goto(BASE);
        await page.waitForFunction(() => typeof supabaseClient !== 'undefined' && supabaseClient !== null, null, { timeout: 8000 });
        return { ctx, page };
    }
    const row = async name => (await db.query(`select name, score, total, stats, pass, has_pass from scores where name = $1`, [name])).rows[0];

    try {
        console.log('— LOGIN —');
        await check('Login con contraseña: mala rechazada, buena entra (verifica el servidor)', async () => {
            const { ctx, page } = await newPage();
            await page.waitForSelector('#user-modal:not(.hidden)');
            await page.fill('#user-input', 'ana');
            await page.click('#user-confirm-btn');
            await page.waitForSelector('#name-pass-input:not(.hidden)');
            await page.fill('#name-pass-input', 'mala');
            await page.click('#user-confirm-btn');
            await page.waitForFunction(() => /incorrecta/i.test(document.getElementById('user-error').textContent), null, { timeout: 5000 });
            await page.fill('#name-pass-input', PASS.ana);
            await page.click('#user-confirm-btn');
            await page.waitForFunction(() => isLoggedIn(), null, { timeout: 8000 });
            const st = await page.evaluate(() => ({ logged: isLoggedIn(), hash: getPassHash('ana'), wallet }));
            assert(st.logged && st.hash.length === 64, `no quedó logueada con llave: ${JSON.stringify(st)}`);
            assert(log.some(l => l.includes('/rpc/bl_check_login')), 'no se verificó en el servidor');
            await ctx.close();
        });

        await check('Sesión antigua sin "llave": pide la contraseña y luego guarda', async () => {
            const { ctx, page } = await newPage({ user: 'bob', loggedIn: true, withHash: false });
            await page.waitForSelector('#name-pass-input:not(.hidden)', { timeout: 8000 });
            const msg = await page.evaluate(() => document.getElementById('user-error').textContent);
            assert(/vuelve a poner tu contraseña/i.test(msg), `mensaje: ${msg}`);
            await page.fill('#name-pass-input', PASS.bob);
            await page.click('#user-confirm-btn');
            await page.waitForFunction(() => isLoggedIn() && !!getPassHash('bob'), null, { timeout: 8000 });
            await page.evaluate(() => { wallet = 321; return pushWalletExact('bob', 321); });
            assert((await row('bob')).score === 321, 'no guardó tras volver a entrar');
            await ctx.close();
        });

        console.log('— GUARDAR PARTIDA —');
        await check('Cartera, total y estadísticas se guardan con la contraseña', async () => {
            const { ctx, page } = await newPage({ user: 'ana', loggedIn: true });
            await page.waitForSelector('#menu-screen:not(.hidden)');
            await page.evaluate(async () => {
                await pushPlayerData('ana', 777, 900);
                statsData.games = 9;
                await pushStats('ana', statsData);
            });
            const r = await row('ana');
            assert(r.score === 777 && r.total === 900 && r.stats.games === 9, JSON.stringify(r));
            await ctx.close();
        });

        await check('Con la llave de OTRA cuenta no se puede guardar (y pide contraseña)', async () => {
            const { ctx, page } = await newPage({ user: 'carl', loggedIn: true });
            await page.waitForSelector('#menu-screen:not(.hidden)');
            const res = await page.evaluate(async () => {
                localStorage.setItem('buscalopas_passhash_carl', 'f'.repeat(64));
                try { await pushWalletExact('carl', 99999); return 'guardó'; } catch (e) { return e.code || e.message; }
            });
            assert(res === '28000', `resultado: ${res}`);
            assert((await row('carl')).score === 10, 'la cartera cambió');
            await page.waitForSelector('#name-pass-input:not(.hidden)', { timeout: 5000 });
            await ctx.close();
        });

        console.log('— ATAQUES DESDE EL NAVEGADOR —');
        await check('Con la clave pública ya no se lee ni se cambia nada ajeno', async () => {
            const { ctx, page } = await newPage({ user: 'carl', loggedIn: true });
            const r = await page.evaluate(async () => {
                const a = await supabaseClient.from('scores').select('name, pass');
                const b = await supabaseClient.from('chat_messages').select('text').eq('user_to', 'bob');
                const c = await supabaseClient.rpc('bl_save_player', { p_name: 'ana', p_pass: null, p_score: 1 });
                const d = await supabaseClient.from('scores').insert({ name: 'hacker', score: 1 });
                return { pass: !!a.error, chat: (b.data || []).length, save: c.error && c.error.code, insert: !!d.error };
            });
            assert(r.pass && r.chat === 0 && r.save === '28000' && r.insert, JSON.stringify(r));
            assert((await row('ana')).score === 777, 'la cartera de ana cambió');
            await ctx.close();
        });

        console.log('— CHAT Y AMIGOS —');
        await check('Chat privado: ana escribe a bob desde la UI, bob lo lee, carl no', async () => {
            const a = await newPage({ user: 'ana', loggedIn: true });
            await a.page.waitForSelector('#menu-screen:not(.hidden)');
            await a.page.evaluate(async () => { await toggleChatPanel(); await openChatWith('bob'); });
            await a.page.fill('#chat-input', 'hola bob, esto es privado');
            await a.page.click('#chat-send-btn');
            await a.page.waitForFunction(() => [...document.querySelectorAll('#chat-messages .chat-msg-text')].some(e => e.textContent.includes('esto es privado')), null, { timeout: 5000 });
            const copies = await a.page.evaluate(() => [...document.querySelectorAll('#chat-messages .chat-msg-text')].filter(e => e.textContent.includes('esto es privado')).length);
            assert(copies === 1, `el mensaje sale ${copies} veces`);
            await a.ctx.close();
            const b = await newPage({ user: 'bob', loggedIn: true });
            const seen = await b.page.evaluate(async () => (await loadChat('ana')).map(m => m.text));
            assert(seen.includes('hola bob, esto es privado'), `bob ve: ${JSON.stringify(seen)}`);
            await b.ctx.close();
            const c = await newPage({ user: 'carl', loggedIn: true });
            const spy = await c.page.evaluate(async () => (await loadChat('ana')).map(m => m.text));
            assert(!spy.includes('hola bob, esto es privado'), 'carl ve el chat de ana y bob');
            await c.ctx.close();
        });

        await check('Amigos: carl pide, ana acepta, ana lo quita', async () => {
            const c = await newPage({ user: 'carl', loggedIn: true });
            assert(await c.page.evaluate(() => postFriendAction('ana', 'request')), 'no se pudo pedir');
            await c.ctx.close();
            const a = await newPage({ user: 'ana', loggedIn: true });
            await a.page.evaluate(() => loadFriends());
            const inc = await a.page.evaluate(() => myIncoming.slice());
            assert(inc.includes('carl'), `entrantes: ${JSON.stringify(inc)}`);
            assert(await a.page.evaluate(() => postFriendAction('carl', 'accept')), 'no se pudo aceptar');
            let f = (await db.query(`select * from friendships where 'carl' in (user_a, user_b)`)).rows;
            assert(f.length === 1, 'sin amistad');
            assert(await a.page.evaluate(() => postFriendAction('carl', 'remove')), 'no se pudo quitar');
            f = (await db.query(`select * from friendships where 'carl' in (user_a, user_b)`)).rows;
            assert(f.length === 0, 'la amistad sigue');
            await a.ctx.close();
        });

        console.log('— INVITADOS Y REGISTRO —');
        await check('Invitado nuevo: entra sin contraseña y su partida se guarda', async () => {
            const { ctx, page } = await newPage();
            await page.waitForSelector('#user-modal:not(.hidden)');
            await page.fill('#user-input', 'Lopero_Nuevo');
            await page.click('#user-confirm-btn');
            await page.waitForSelector('#menu-screen:not(.hidden)', { timeout: 8000 });
            await page.evaluate(async () => { await pushPlayerData('Lopero_Nuevo', 25, 25); });
            const r = await row('Lopero_Nuevo');
            assert(r && r.score === 25 && r.has_pass === false, JSON.stringify(r));
            await ctx.close();
        });

        await check('Registro desde invitado: el dinero se muda y el invitado queda a cero', async () => {
            const { ctx, page } = await newPage({ user: 'invitado' });
            await page.waitForSelector('#menu-screen:not(.hidden)');
            await page.waitForFunction(() => wallet === 41, null, { timeout: 5000 });
            await page.evaluate(() => doCreatePassword('Dani_Lopez', 'clave-de-dani'));
            await page.waitForFunction(() => getUsername() === 'Dani_Lopez' && isLoggedIn(), null, { timeout: 8000 });
            await page.waitForTimeout(600);
            const dani = await row('Dani_Lopez');
            const inv = await row('invitado');
            assert(dani && dani.pass.startsWith('$2') && dani.score === 41, `dani: ${JSON.stringify(dani)}`);
            assert(inv.score === 0, `invitado: ${JSON.stringify(inv)}`);
            await ctx.close();
        });

        await check('Registrar un nombre ya cogido (otras mayúsculas) da error claro', async () => {
            const { ctx, page } = await newPage({ user: 'Lopero_Nuevo' });
            await page.waitForSelector('#menu-screen:not(.hidden)');
            await page.evaluate(() => { passModalEl.classList.remove('hidden'); return doCreatePassword('ANA', 'lo-que-sea'); });
            const err = await page.evaluate(() => document.getElementById('pass-error').textContent);
            assert(/uso/i.test(err), `error: ${err}`);
            assert((await row('ana')).pass.startsWith('$2'), 'ana cambió');
            await ctx.close();
        });

        console.log('— LUCIFER Y SUGERENCIAS —');
        await check('Un invitado envía una sugerencia', async () => {
            const { ctx, page } = await newPage({ user: 'Lopero_Nuevo' });
            await page.evaluate(() => openSuggestionsModal());
            await page.fill('#suggestions-textarea', 'Más tableros, porfa');
            await page.click('#suggestions-save-btn');
            await page.waitForFunction(() => /gracias/i.test(document.getElementById('suggestions-status').textContent), null, { timeout: 5000 });
            await ctx.close();
        });

        await check('Lucifer lee el buzón y manda un aviso; los demás no pueden', async () => {
            const l = await newPage({ user: 'Lucifer', loggedIn: true });
            await l.page.waitForSelector('#menu-screen:not(.hidden)');
            await l.page.evaluate(() => openSuggestionsModal());
            await l.page.waitForFunction(() => document.getElementById('suggestions-list').textContent.includes('Más tableros'), null, { timeout: 5000 });
            await l.page.evaluate(async () => { closeAllModals(); await toggleChatPanel(); await openChatWith(BROADCAST_KEY); });
            await l.page.fill('#chat-input', 'Aviso: torneo el viernes');
            await l.page.click('#chat-send-btn');
            await l.page.waitForTimeout(500);
            const b = (await db.query(`select text from chat_messages where user_to = '__avisos_lucifer__'`)).rows;
            assert(b.some(x => x.text === 'Aviso: torneo el viernes'), 'el aviso no se guardó');
            await l.ctx.close();
            const a = await newPage({ user: 'ana', loggedIn: true });
            const r = await a.page.evaluate(async () => {
                const s = await supabaseClient.rpc('bl_suggestions_list', { p_me: 'ana', p_pass: getPassHash('ana') });
                const m = await supabaseClient.rpc('bl_chat_send', { p_me: 'ana', p_pass: getPassHash('ana'), p_to: BROADCAST_KEY, p_text: 'falso' });
                const pub = (await loadBroadcast()).map(x => x.text);
                return { s: s.error && s.error.code, m: m.error && m.error.code, pub };
            });
            assert(r.s === '28000' && r.m === '28000', JSON.stringify(r));
            assert(r.pub.includes('Aviso: torneo el viernes'), 'ana no ve el aviso público');
            await a.ctx.close();
        });

        console.log('— RANKING —');
        await check('El ranking se carga y no expone contraseñas', async () => {
            const { ctx, page } = await newPage({ user: 'ana', loggedIn: true });
            const lb = await page.evaluate(() => fetchLeaderboard());
            assert(lb.length >= 5 && lb.every(p => !('pass' in p)), JSON.stringify(lb.slice(0, 2)));
            await ctx.close();
        });

        await check('Ninguna petición salió hacia el Supabase real', async () => {
            assert(escaped.length === 0, `escapadas: ${escaped.slice(0, 3).join(', ')}`);
        });
    } finally {
        await browser.close();
        if (server) server.kill();
    }

    console.log(`\n=== ${passed} aprobados, ${failed} fallidos ===`);
    if (failed) {
        failures.forEach(f => console.log('  - ' + f));
        console.log('\nÚltimas peticiones:\n  ' + log.slice(-15).join('\n  '));
        process.exit(1);
    }
})().catch(e => { console.error('Fatal:', e); process.exit(1); });
