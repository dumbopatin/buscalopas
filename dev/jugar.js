// Buscalopas — abre el juego en local (versión Node de jugar.sh; funciona en
// Windows, Linux/WSL y Mac).   Uso:  cd dev && npm run jugar
//
// Levanta server.js si no está corriendo, abre el navegador en localhost:3000
// y te da las direcciones para probar desde el MÓVIL:
//   1) red Wi-Fi de casa      -> http://<IP-del-PC>:3000/
//   2) túnel Cloudflare       -> https://<palabras-aleatorias>.trycloudflare.com/
//      Sirve aunque el móvil no llegue al PC por red local. La URL CAMBIA en
//      cada arranque; este script la imprime cada vez (con QR).
//
// Para el túnel hace falta cloudflared (opcional):
//   Windows:  winget install Cloudflare.cloudflared
//   Linux:    ~/.local/bin/cloudflared  (o variable CLOUDFLARED_BIN)
// El QR sale con el paquete npm qrcode-terminal (ya en devDependencies).
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const { ensureServer, openBrowser, lanIp } = require('./lanzador-comun');

const PORT = Number(process.env.PORT) || 3000;
const URL = `http://localhost:${PORT}/`;
const children = [];

function printQr(url) {
    try {
        const qrcode = require('qrcode-terminal');
        console.log('   📷 Escanea este código con la cámara del móvil:');
        qrcode.generate(url, { small: true });
    } catch (_) {
        console.log('   ℹ️  Para que salga el QR: cd dev && npm install');
    }
}

function findCloudflared() {
    const candidates = [];
    if (process.env.CLOUDFLARED_BIN) candidates.push(process.env.CLOUDFLARED_BIN);
    const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
    candidates.push(path.join(os.homedir(), '.local', 'bin', exe));
    if (process.platform === 'win32') {
        candidates.push('C:\\Program Files (x86)\\cloudflared\\cloudflared.exe');
        candidates.push('C:\\Program Files\\cloudflared\\cloudflared.exe');
    }
    for (const c of candidates) if (c && fs.existsSync(c)) return c;
    // ¿En el PATH?
    const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['cloudflared'], { encoding: 'utf8' });
    if (which.status === 0) return which.stdout.split(/\r?\n/)[0].trim() || null;
    return null;
}

function startTunnel(bin) {
    return new Promise(resolve => {
        const logPath = path.join(os.tmpdir(), 'buscalopas-cloudflared.log');
        const log = fs.createWriteStream(logPath);
        const cf = spawn(bin, ['tunnel', '--url', URL, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
        children.push(cf);
        let done = false;
        const finish = v => { if (!done) { done = true; resolve({ url: v, logPath }); } };
        const onData = buf => {
            log.write(buf);
            const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
            if (m) finish(m[0]);
        };
        cf.stdout.on('data', onData);
        cf.stderr.on('data', onData);
        cf.on('error', () => finish(null));
        cf.on('exit', () => finish(null));
        setTimeout(() => finish(null), 25000);
    });
}

function cleanup() {
    for (const c of children) { try { c.kill(); } catch (_) {} }
}

(async () => {
    const server = await ensureServer(PORT);
    if (server) children.push(server);

    console.log(`▶️  Abriendo Buscalopas en ${URL} ...`);
    console.log('   (cierra esta ventana o pulsa Ctrl+C para apagar el servidor)');

    // 1) Dirección local para el móvil en la misma red Wi-Fi.
    const ip = lanIp();
    if (ip) console.log(`   📱 Desde el móvil (misma red Wi-Fi): http://${ip}:${PORT}/`);

    // 2) Túnel Cloudflare: URL pública para el móvil desde CUALQUIER red.
    let cfUrl = null;
    const cfBin = findCloudflared();
    if (cfBin) {
        const t = await startTunnel(cfBin);
        cfUrl = t.url;
        if (cfUrl) {
            console.log(`   📡 Desde el móvil (túnel, cualquier red): ${cfUrl}`);
            console.log('      (la URL cambia en cada arranque; esta ventana la recuerda)');
        } else {
            console.log(`   ⚠️  El túnel no ha dado URL aún: revisa ${t.logPath}`);
        }
    } else {
        const how = process.platform === 'win32' ? 'winget install Cloudflare.cloudflared' : 'instala cloudflared en ~/.local/bin/cloudflared';
        console.log(`   📡 Para la URL de túnel (móvil en cualquier red): ${how}`);
    }

    // QR del túnel (o de la LAN si no hay túnel).
    if (cfUrl) printQr(cfUrl);
    else if (ip) printQr(`http://${ip}:${PORT}/`);

    openBrowser(URL);

    process.on('SIGINT', () => { cleanup(); process.exit(0); });
    process.on('exit', cleanup);

    if (server) {
        server.on('exit', code => { console.log(`Servidor parado (código ${code}).`); cleanup(); process.exit(0); });
    } else {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.question('Servidor ya en marcha. Pulsa Enter para cerrar...', () => { rl.close(); cleanup(); process.exit(0); });
    }
})().catch(e => {
    console.error('❌ ' + e.message);
    cleanup();
    process.exit(1);
});
