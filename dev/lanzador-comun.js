// Buscalopas — utilidades compartidas por jugar.js y preview-mobile.js
// (arrancar server.js si no está corriendo, abrir el navegador, IP de la LAN).
// Funciona igual en Windows, Linux (WSL) y Mac. Vive en dev/ (no se sube).
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DEV_DIR = __dirname;

// ¿Responde ya algo en esta URL? (1s de timeout)
function isUp(url) {
    return new Promise(resolve => {
        const req = http.get(url, res => { res.resume(); resolve(true); });
        req.setTimeout(1000, () => { req.destroy(); resolve(false); });
        req.on('error', () => resolve(false));
    });
}

// Arranca server.js en el puerto indicado si no está ya corriendo.
// Devuelve el proceso hijo (o null si ya había uno).
async function ensureServer(port) {
    const url = `http://localhost:${port}/`;
    if (await isUp(url)) return null;
    const log = fs.openSync(path.join(DEV_DIR, 'server.log'), 'a');
    const child = spawn(process.execPath, [path.join(DEV_DIR, 'server.js')], {
        cwd: DEV_DIR,
        env: { ...process.env, PORT: String(port) },
        stdio: ['ignore', log, log]
    });
    for (let i = 0; i < 20; i++) {
        if (await isUp(url)) return child;
        await new Promise(r => setTimeout(r, 250));
    }
    console.log(`   ⚠️  El servidor tarda en responder: revisa ${path.join(DEV_DIR, 'server.log')}`);
    return child;
}

// Abre una URL en el navegador por defecto del sistema.
function openBrowser(url) {
    let cmd, args;
    if (process.platform === 'win32') { cmd = 'cmd'; args = ['/c', 'start', '""', url]; }
    else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
    else { cmd = 'xdg-open'; args = [url]; }
    try {
        spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).unref();
    } catch (_) { /* sin navegador: no pasa nada */ }
}

// IP de la red local (Wi-Fi/cable), evitando adaptadores virtuales
// (WSL, Hyper-V, VirtualBox, VMware, Docker, VPN...).
function lanIp() {
    const VIRTUAL = /(vEthernet|WSL|Hyper-V|VirtualBox|VMware|docker|br-|veth|Loopback|tailscale|zerotier|vpn)/i;
    const candidates = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
        if (VIRTUAL.test(name)) continue;
        for (const a of addrs || []) {
            if (a.family !== 'IPv4' && a.family !== 4) continue;
            if (a.internal || a.address.startsWith('169.254.')) continue;
            candidates.push(a.address);
        }
    }
    // Preferir rangos típicos de casa (192.168.x / 10.x) sobre 172.x.
    candidates.sort((a, b) => score(b) - score(a));
    return candidates[0] || null;
    function score(ip) { return ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : 1; }
}

module.exports = { isUp, ensureServer, openBrowser, lanIp, DEV_DIR };
