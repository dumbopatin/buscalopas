#!/usr/bin/env node
// setup-lucifer.js — Crea/actualiza el usuario de pruebas "Lucifer" en Supabase.
// Útil cuando el juego está desplegado (sin servidor local): Lucifer debe existir
// en la tabla 'scores' con su contraseña para poder entrar.
//
// Uso (con el blindaje de dev/supabase-seguridad.sql ya aplicado):
//   Crear Lucifer (si no existe):
//     LUCIFER_PASS=nueva-clave node dev/setup-lucifer.js
//   CAMBIAR su contraseña (si ya existe; hace falta la actual):
//     LUCIFER_OLD_PASS=clave-actual LUCIFER_PASS=nueva-clave node dev/setup-lucifer.js
// OJO: el repositorio es PÚBLICO: no uses la contraseña por defecto 'lucifer'
// en producción (cualquiera podría entrar como Lucifer y mandar avisos).
//
// Usa la clave anónima de config.js y las funciones bl_* (comprueban la
// contraseña en el servidor).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const cfgSrc = fs.readFileSync(path.join(root, 'config.js'), 'utf8');
const SUPABASE_URL = (cfgSrc.match(/SUPABASE_URL\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const SUPABASE_ANON_KEY = (cfgSrc.match(/SUPABASE_ANON_KEY\s*=\s*['"]([^'"]+)['"]/) || [])[1];

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.error('❌ config.js no tiene SUPABASE_URL / SUPABASE_ANON_KEY');
    process.exit(1);
}

const NAME = 'Lucifer';
const PASS = process.env.LUCIFER_PASS || 'lucifer';
const HASH = crypto.createHash('sha256').update(`buscalopas::${NAME}::${PASS}`).digest('hex');

const ALL = ['rizao', 'subidon', 'iman', 'vidente', 'papu', 'rastreador', 'milagro', 'ultimobaile', 'mala', 'sombra', 'gafe', 'dragon'];
const owned = {};
const active = {};
for (const id of ALL) { owned[id] = true; active[id] = true; }

const stats = {
    games: 0, wins: 0, losses: 0, bestEarning: 0, spizSaved: 0,
    timePlayed: 0, luciferReached: 0, turulosWins: 0, correctTurulos: 0,
    lopa: {
        shopUnlocked: true,
        owned,
        active,
        charges: { milagro: 3, ultimobaile: 3, vidente: 3 },
        levels: { spiz: 5, dinero: 5 },
        uses: {},
        order: [],
        relicGames: 0,
        acquired: {}
    },
    by: {}
};

const OLD_PASS = process.env.LUCIFER_OLD_PASS || '';
const OLD_HASH = OLD_PASS ? crypto.createHash('sha256').update(`buscalopas::${NAME}::${OLD_PASS}`).digest('hex') : null;

async function rpc(fn, args) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(args)
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${txt.slice(0, 300)}`);
    return txt ? JSON.parse(txt) : null;
}

async function main() {
    if (!process.env.LUCIFER_PASS) {
        console.error('❌ Indica la contraseña: LUCIFER_PASS=... (no uses la de por defecto en producción)');
        process.exit(1);
    }
    await rpc('bl_set_password', { p_name: NAME, p_new_pass: HASH, p_old_pass: OLD_HASH });
    await rpc('bl_save_player', { p_name: NAME, p_pass: HASH, p_stats: stats });
    console.log('✅ Lucifer creado/actualizado en Supabase.');
    console.log('   Contraseña nueva aplicada. Todos los LopAmuletos + cargas + niveles 5.');
    console.log('   (Si ya existía y falló con auth: pasa la actual en LUCIFER_OLD_PASS.)');
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
