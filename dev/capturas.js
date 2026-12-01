// capturas.js — Saca capturas de TODAS las pantallas del juego en PC y móvil
// y hace comprobaciones automáticas de UI (scroll horizontal, elementos que se
// salen de la pantalla, errores de consola, imágenes rotas, botones tapados).
//
// Uso:  cd dev && npm run capturas            (todas las vistas)
//       VIEWS=mobile npm run capturas         (solo una: desktop|laptop|mobile|small|tablet|landscape)
//       ONLY=shop,chat npm run capturas       (solo algunas pantallas)
// Salida: dev/capturas/<vista>/<nn-pantalla>.png + dev/capturas/informe.json
// (dev/capturas/ está en .gitignore).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { ensureServer } = require('./lanzador-comun');

const PORT = 3988;
const BASE = `http://localhost:${PORT}/`;
const OUT = path.join(__dirname, 'capturas');
const PLAYER = 'LopataTest';

const VIEWS = {
    desktop: { viewport: { width: 1920, height: 1080 } },
    laptop: { viewport: { width: 1366, height: 768 } },
    mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    small: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    landscape: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
};

const SEED_STATS = {
    games: 12, wins: 5, losses: 7, bestEarning: 600, spizSaved: 3, timePlayed: 900,
    luciferReached: 2, turulosWins: 1, correctTurulos: 49,
    lopa: {
        shopUnlocked: true, ipod: true,
        owned: { rizao: true, subidon: true, iman: true, vidente: true, papu: true, rastreador: true,
            milagro: true, ultimobaile: true, mala: true, sombra: true, gafe: true, board15: true, board20: true, chami: true },
        active: { papu: true, vidente: true, iman: true, rastreador: false, rizao: true },
        charges: { milagro: 1, ultimobaile: 1, vidente: 1, subidon: 1 },
        levels: { spiz: 3, dinero: 3 }, uses: { subidon: 0 },
        order: ['papu', 'rizao', 'iman', 'subidon', 'vidente', 'rastreador', 'milagro', 'ultimobaile', 'mala', 'sombra', 'gafe']
    },
    by: {}
};
const FAKE_LB = [
    { name: 'TopUno', total: 9000 }, { name: 'TopDos', total: 8000 }, { name: 'TopTres', total: 7000 },
    { name: 'TopCuatro', total: 6000 }, { name: 'TopCinco', total: 5000 }, { name: 'SeisLopero', total: 4000 },
    { name: PLAYER, total: 3000 }, { name: 'UnNombreMuyLargoDeJugador', total: 120 }
];
const CHAT = [
    { from: 'TopUno', text: '¿Qué pasa lopero? ¿Echamos una?', ts: Date.now() - 600000 },
    { from: PLAYER, text: 'Dale, voy en difícil 18x18 😈', ts: Date.now() - 500000 },
    { from: 'TopUno', text: 'Un mensaje bastante largo para ver cómo se parte el texto en varias líneas dentro del globo del chat sin romper nada', ts: Date.now() - 400000 }
];

function api(route) {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const j = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/api/leaderboard') return j({ players: FAKE_LB });
    if (p === '/api/player') return j({ name: PLAYER, score: null, total: null, pass: null, stats: null });
    if (p === '/api/players') return j({ names: FAKE_LB.map(x => x.name) });
    if (p === '/api/user') return j({ exists: true });
    if (p === '/api/search') return j({ names: ['TopUno', 'TopDos'] });
    if (p === '/api/friends') return j({ friends: ['TopUno', 'TopDos'], incoming: ['OtroAmigo'], outgoing: [] });
    if (p === '/api/chat/broadcast') return j({ messages: [{ from: 'Lucifer', text: 'Aviso de prueba para todos', ts: Date.now() }] });
    if (p === '/api/chat') return j({ messages: url.searchParams.get('with') ? CHAT : [] });
    if (p === '/api/suggestions') return j({ list: [] });
    return j({ ok: true });
}

// Pantallas: cada una recibe la página ya en el menú principal (logueado).
const SCREENS = [
    ['login', { fresh: true }, async p => { await p.waitForSelector('#user-modal:not(.hidden)'); }],
    ['menu', {}, async () => {}],
    ['user-dropdown', {}, async p => { await p.evaluate(() => toggleDropdown()); }],
    ['partida-9', {}, async p => { await start(p, '9'); }],
    ['partida-9-jugada', {}, async p => { await start(p, '9'); await playSome(p, 12); }],
    ['partida-14', {}, async p => { await start(p, '14'); await playSome(p, 6); }],
    ['partida-18', {}, async p => { await start(p, '18'); await playSome(p, 6); }],
    ['partida-lucifer', {}, async p => { await start(p, '9'); await playSome(p, 6); await p.evaluate(() => enterLuciferState()); await p.waitForTimeout(600); }],
    ['victoria', {}, async p => { await start(p, '9'); await playSome(p, 4); await p.evaluate(() => winGame()); await p.waitForTimeout(1500); await dismissNotices(p); }],
    ['derrota', {}, async p => { await start(p, '9'); await playSome(p, 4); await p.evaluate(() => { const m = mines[mines.length - 1]; handleReveal(m.r, m.c); }); await p.waitForTimeout(1800); await dismissNotices(p); }],
    ['tienda', {}, async p => { await p.evaluate(() => openShopModal()); }],
    ['dragon-ampliado', {}, async p => { await p.evaluate(() => { openShopModal(); openDragonView(); }); }],
    ['ajustes', {}, async p => { await p.evaluate(() => openSettingsModal()); }],
    ['info', {}, async p => { await p.evaluate(() => openInfoModal()); }],
    ['lore', {}, async p => { await p.evaluate(() => openLoreModal()); }],
    ['sugerencias', {}, async p => { await p.evaluate(() => openSuggestionsModal()); }],
    ['amigos', {}, async p => { await p.evaluate(() => openFriendsModal()); await p.waitForTimeout(500); }],
    ['perfil-jugador', {}, async p => { await p.evaluate(() => openPlayerModal('TopUno')); await p.waitForTimeout(500); }],
    ['chat-lista', {}, async p => { await p.evaluate(() => toggleChatPanel()); await p.waitForTimeout(600); }],
    ['chat-conversacion', {}, async p => { await p.evaluate(async () => { await toggleChatPanel(); await openChatWith('TopUno'); }); await p.waitForTimeout(700); }],
    ['ranking', {}, async p => { await p.evaluate(() => toggleRankingPanel()); await p.waitForTimeout(500); }],
    ['solicitudes', {}, async p => { await p.evaluate(() => toggleRequestsDropdown()); await p.waitForTimeout(500); }],
    ['amuleto', {}, async p => { await p.evaluate(() => openAmuletModal('vidente')); }],
    ['amuletos-panel', {}, async p => { await p.evaluate(() => toggleHudAmuletsPanel()); }],
    ['toast', {}, async p => { await p.evaluate(() => showNotification('🎵 Canción nueva', 'Has desbloqueado "Duele el Amor"', 'Ya suena en tu iPod', 'success')); await p.waitForTimeout(400); }],
    ['confirmacion', {}, async p => { await p.evaluate(() => showConfirmBubble('¿Seguro que quieres cerrar sesión?', () => {})); }],
    ['cambiar-pass', {}, async p => { await p.evaluate(() => openPassModal('LopataTest')); }],
    ['cambiar-contrasena', {}, async p => { await p.evaluate(() => openChangePassModal()); }]
];

async function start(p, qty) {
    await p.selectOption('#quantity', qty).catch(() => {});
    await p.evaluate(() => startGame());
    await p.waitForSelector('#board .cell');
    await p.waitForTimeout(300);
}
async function playSome(p, n) {
    // Revela n celdas seguras y pone un par de turulos (banderas) en minas.
    await p.evaluate(count => {
        let done = 0;
        for (let r = 0; r < size && done < count; r++) for (let c = 0; c < size && done < count; c++) {
            if (revealed[r][c] || turulos[r][c]) continue;
            if (spizCell && spizCell.r === r && spizCell.c === c) continue;
            if (mines.some(m => m.r === r && m.c === c)) continue;
            handleReveal(r, c); done++;
        }
        for (const m of mines.slice(0, 2)) { try { handleTurulo(m.r, m.c); } catch (e) {} }
    }, n);
    await p.waitForTimeout(300);
}
async function dismissNotices(p) {
    for (let i = 0; i < 6; i++) {
        const btn = await p.$('#notice-modal:not(.hidden) #notice-next-btn');
        if (!btn) break;
        await btn.click().catch(() => {});
        await p.waitForTimeout(400);
    }
    await p.waitForTimeout(600);
}

// Comprobaciones automáticas sobre lo que está visible.
async function audit(p) {
    return p.evaluate(() => {
        const vw = window.innerWidth, vh = window.innerHeight;
        const issues = [];
        const de = document.documentElement;
        if (de.scrollWidth > vw + 1) issues.push(`scroll horizontal de página: ${de.scrollWidth}px > ${vw}px`);
        const visible = el => {
            const s = getComputedStyle(el);
            if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };
        const label = el => {
            const id = el.id ? '#' + el.id : '';
            const cls = el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '';
            return `${el.tagName.toLowerCase()}${id}${cls}`;
        };
        // Elementos interactivos fuera de la pantalla, tapados o demasiado pequeños para el dedo.
        const touch = matchMedia('(max-width: 768px)').matches;
        for (const el of document.querySelectorAll('button, a, input, select, textarea, [role=button]')) {
            if (!visible(el)) continue;
            // Si está dentro de algo con scroll propio, no es un fallo que se salga.
            let scroller = false;
            for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
                const s = getComputedStyle(a);
                if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && (a.scrollHeight > a.clientHeight || a.scrollWidth > a.clientWidth)) { scroller = true; break; }
            }
            const r = el.getBoundingClientRect();
            if (!scroller && (r.right > vw + 1 || r.left < -1)) {
                issues.push(`se sale por el lado: ${label(el)} [${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}]`);
                continue;
            }
            if (!scroller && (r.bottom > vh + 1 || r.top < -1)) {
                const pageScrolls = de.scrollHeight > vh + 1;
                issues.push(`${pageScrolls ? 'bajo el pliegue (hay que hacer scroll)' : 'fuera de pantalla'}: ${label(el)} [y=${Math.round(r.top)} de ${vh}]`);
                continue;
            }
            if (touch && (r.width < 28 || r.height < 28) && !el.closest('#board')) {
                issues.push(`objetivo táctil pequeño: ${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
            }
            const cx = Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(vh - 1, Math.max(0, r.top + r.height / 2));
            const top = document.elementFromPoint(cx, cy);
            // Lo que tapa un modal/panel abierto por encima es lo esperado: solo
            // cuenta si el elemento tapado está DENTRO de esa misma capa.
            const OVERLAY = '.modal, #confirm-bubble, #chat-panel, #user-dropdown, #hud-amulets-panel, #ranking-panel, #requests-dropdown, #dragon-view, #notice-modal, #result-modal';
            const layer = top && top.closest(OVERLAY);
            const expected = layer && !layer.contains(el);
            if (!scroller && !expected && top && top !== el && !el.contains(top) && !top.contains(el)) {
                issues.push(`tapado: ${label(el)} por ${label(top)}`);
            }
        }
        // Texto que se desborda de su caja (cortado).
        for (const el of document.querySelectorAll('h1,h2,h3,p,span,div,button,label')) {
            if (!visible(el) || el.children.length) continue;
            const s = getComputedStyle(el);
            if (s.overflow === 'visible' && s.textOverflow !== 'ellipsis') continue;
            if (el.scrollWidth > el.clientWidth + 2 && s.whiteSpace === 'nowrap' && s.textOverflow !== 'ellipsis') {
                issues.push(`texto cortado: ${label(el)} "${el.textContent.trim().slice(0, 30)}"`);
            }
        }
        for (const img of document.images) {
            if (visible(img) && img.complete && img.naturalWidth === 0) issues.push(`imagen rota: ${img.getAttribute('src')}`);
        }
        return [...new Set(issues)].slice(0, 40);
    });
}

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const server = await ensureServer(PORT);
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
    const views = process.env.VIEWS ? process.env.VIEWS.split(',') : Object.keys(VIEWS);
    const report = {};
    try {
        for (const v of views) {
            const dir = path.join(OUT, v);
            fs.mkdirSync(dir, { recursive: true });
            report[v] = {};
            let n = 0;
            for (const [name, opts, fn] of SCREENS) {
                n++;
                if (only && !only.includes(name)) continue;
                const ctx = await browser.newContext(VIEWS[v]);
                await ctx.route('**cdn.jsdelivr.net**', r => r.abort());
                await ctx.route('**supabase.co**', r => r.abort());
                await ctx.route('**/api/**', api);
                if (!opts.fresh) {
                    await ctx.addInitScript(({ name, stats }) => {
                        localStorage.setItem('buscalopas_username', name);
                        localStorage.setItem('buscalopas_loggedin', '1');
                        localStorage.setItem('buscalopas_wallet', '5000');
                        localStorage.setItem('buscalopas_total', '5000');
                        localStorage.setItem('buscalopas_stats_' + name, stats);
                        localStorage.setItem('buscalopas_volume', '0');
                    }, { name: PLAYER, stats: JSON.stringify(SEED_STATS) });
                }
                const page = await ctx.newPage();
                const errors = [];
                page.on('pageerror', e => errors.push('JS: ' + e.message));
                page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(m.text())) errors.push('console: ' + m.text()); });
                page.on('dialog', d => d.accept().catch(() => {}));
                const file = `${String(n).padStart(2, '0')}-${name}.png`;
                try {
                    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
                    if (!opts.fresh) await page.waitForSelector('#menu-screen:not(.hidden)', { timeout: 8000 });
                    await page.waitForTimeout(500);
                    await fn(page);
                    await page.waitForTimeout(450);
                    await page.screenshot({ path: path.join(dir, file) });
                    const issues = await audit(page);
                    report[v][name] = { file: `${v}/${file}`, issues, errors };
                } catch (e) {
                    report[v][name] = { file: null, issues: [], errors: [...errors, 'FALLO AL CAPTURAR: ' + e.message.split('\n')[0]] };
                }
                const r = report[v][name];
                const nIss = r.issues.length + r.errors.length;
                console.log(`${nIss ? '⚠️ ' : '✅'} ${v.padEnd(7)} ${name.padEnd(18)} ${nIss ? nIss + ' avisos' : ''}`);
                await ctx.close();
            }
        }
    } finally {
        await browser.close();
        if (server) server.kill();
    }
    fs.writeFileSync(path.join(OUT, 'informe.json'), JSON.stringify(report, null, 2));
    console.log(`\nCapturas en ${OUT}  ·  informe: ${path.join(OUT, 'informe.json')}`);
})().catch(e => { console.error('Fatal:', e); process.exit(1); });
