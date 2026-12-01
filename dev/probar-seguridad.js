// probar-seguridad.js — MODO PRUEBA del blindaje de Supabase, sin tocar producción.
//
// 1. Copia (SOLO LECTURA) los datos actuales de tu Supabase: jugadores (con sus
//    contraseñas, para que puedas entrar con la tuya), amigos, chats y
//    sugerencias. Si ya no se pueden leer (blindaje aplicado), usa datos de demo.
// 2. Los mete en un PostgreSQL local EN MEMORIA y les aplica
//    dev/supabase-seguridad.sql.
// 3. Sirve el juego en http://localhost:4100 apuntando a esa copia.
// Todo lo que hagas aquí se pierde al cerrar. Producción no se modifica nunca.
//
// Uso:  cd dev && npm run probar-seguridad
//       npm run probar-seguridad -- --demo        (sin copiar tus datos)
//       npm run probar-seguridad -- --no-abrir    (no abrir el navegador)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createDb, nodeRestHandler } = require('./pglite-supabase');
const { openBrowser } = require('./lanzador-comun');

const PORT = Number(process.env.PORT) || 4100;
const ROOT = path.join(__dirname, '..');
const LOCAL_URL = `http://localhost:${PORT}`;
const cfgSrc = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
const PROD_URL = (cfgSrc.match(/SUPABASE_URL\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const PROD_KEY = (cfgSrc.match(/SUPABASE_ANON_KEY\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const sha = (n, p) => crypto.createHash('sha256').update(`buscalopas::${n}::${p}`).digest('hex');

async function readProd(table, select) {
    const res = await fetch(`${PROD_URL}/rest/v1/${table}?select=${select}`, {
        headers: { apikey: PROD_KEY, Authorization: `Bearer ${PROD_KEY}` }
    });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status}`);
    return res.json();
}

async function copyFromProd(db) {
    const scores = await readProd('scores', 'name,score,total,pass,stats');
    if (!scores.some(r => r.pass && !String(r.pass).startsWith('$2'))) {
        throw new Error('las contraseñas ya no se pueden leer (¿blindaje ya aplicado?)');
    }
    for (const r of scores) {
        await db.query('insert into scores (name, score, total, pass, stats) values ($1, $2, $3, $4, $5)',
            [r.name, r.score || 0, r.total || 0, r.pass || null, JSON.stringify(r.stats || {})]);
    }
    const tables = [
        ['friendships', 'user_a,user_b'],
        ['friend_requests', 'from_name,to_name'],
        ['chat_messages', 'user_from,user_to,text,created_at'],
        ['suggestions', 'username,note,created_at']
    ];
    const counts = { scores: scores.length };
    for (const [t, cols] of tables) {
        let rows = [];
        try { rows = await readProd(t, cols); } catch (e) { rows = []; }
        const keys = cols.split(',');
        for (const r of rows) {
            await db.query(`insert into ${t} (${cols}) values (${keys.map((_, i) => '$' + (i + 1)).join(',')}) on conflict do nothing`,
                keys.map(k => r[k]));
        }
        counts[t] = rows.length;
    }
    return counts;
}

async function demoData(db) {
    await db.query(`insert into scores (name, score, total, pass, stats) values
        ('ana', 300, 900, $1, '{}'), ('bob', 120, 400, $2, '{}'),
        ('Lucifer', 0, 0, $3, '{}'), ('invitado', 41, 41, null, '{}')`,
    [sha('ana', 'ana1234'), sha('bob', 'bob1234'), sha('Lucifer', 'lucifer1234')]);
    await db.exec(`insert into friendships (user_a, user_b) values ('ana', 'bob');
        insert into chat_messages (user_from, user_to, text, created_at) values ('bob', 'ana', 'hola ana (mensaje de demo)', 1700000000000);`);
}

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml'
};

// config.js del juego, pero apuntando al Supabase local y con un cartel bien
// visible de que esto es una prueba.
function testConfig() {
    return cfgSrc
        .replace(/SUPABASE_URL\s*=\s*['"][^'"]+['"]/, `SUPABASE_URL = '${LOCAL_URL}'`) + `
// --- MODO PRUEBA (dev/probar-seguridad.js) ---
document.addEventListener('DOMContentLoaded', () => {
    const b = document.createElement('div');
    b.textContent = '🧪 MODO PRUEBA · copia local, producción NO se toca';
    b.style.cssText = 'position:fixed;left:50%;bottom:6px;transform:translateX(-50%);z-index:99999;background:#e63946;color:#fff;font:700 12px sans-serif;padding:4px 12px;border-radius:999px;pointer-events:none;opacity:.9';
    document.body.appendChild(b);
});
`;
}

(async () => {
    const demo = process.argv.includes('--demo');
    console.log('🧪 Preparando el modo prueba del blindaje...');
    const db = await createDb({ secure: false });
    let info;
    if (!demo) {
        try {
            const c = await copyFromProd(db);
            info = `copia de tus datos reales (${c.scores} jugadores, ${c.chat_messages} mensajes, ${c.friendships} amistades). Entra con tu usuario y contraseña de siempre.`;
        } catch (e) {
            console.log(`   (no se pudieron copiar los datos reales: ${e.message}; uso datos de demo)`);
        }
    }
    if (!info) {
        await demoData(db);
        info = 'datos de DEMO. Usuarios: ana / ana1234 · bob / bob1234 · Lucifer / lucifer1234 · invitado (sin contraseña).';
    }
    await db.exec(fs.readFileSync(path.join(__dirname, 'supabase-seguridad.sql'), 'utf8'));

    const log = [];
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, LOCAL_URL);
            if (url.pathname.startsWith('/rest/v1/')) return await nodeRestHandler(db, req, res, log);
            if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/realtime/') || url.pathname.startsWith('/auth/')) {
                res.writeHead(404, { 'content-type': 'application/json' });
                return res.end('{}');
            }
            if (url.pathname === '/config.js') {
                res.writeHead(200, { 'content-type': MIME['.js'], 'cache-control': 'no-store' });
                return res.end(testConfig());
            }
            const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
            const file = path.normalize(path.join(ROOT, rel));
            if (!file.startsWith(ROOT) || file.startsWith(path.join(ROOT, 'dev')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                res.writeHead(404); return res.end('No encontrado');
            }
            res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
            fs.createReadStream(file).pipe(res);
        } catch (e) {
            res.writeHead(500); res.end(String(e.message));
        }
    });
    // El websocket de tiempo real no existe en local: se corta (el juego usa
    // su respaldo, que comprueba los chats cada pocos segundos).
    server.on('upgrade', (req, socket) => socket.destroy());
    server.listen(PORT, () => {
        console.log(`\n✅ Listo: ${LOCAL_URL}`);
        console.log(`   Datos: ${info}`);
        console.log('   Prueba: entrar, jugar y ganar dinero, chat, amigos, registrarte, sugerencias...');
        console.log('   Todo vive en memoria y se borra al cerrar esta ventana (Ctrl+C).\n');
        if (!process.argv.includes('--no-abrir')) openBrowser(LOCAL_URL + '/');
    });
})().catch(e => { console.error('❌', e); process.exit(1); });
