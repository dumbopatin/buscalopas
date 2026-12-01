// Buscalopas — abre el juego en una ventana de Chromium con viewport de móvil
// (390x844 + táctil, tipo iPhone 12/13/14) para ver/arreglar la UI móvil sin
// teléfono. NO se sube a Netlify.
//
// Uso:  cd dev && npm run movil          (arranca su propio server en :3999)
//       node preview-mobile.js <URL>      (usa un servidor ya levantado;
//                                          así lo llama preview-mobile.sh)
// Si no sale la ventana: cd dev && npx playwright install chromium
const { chromium } = require('playwright');
const { ensureServer } = require('./lanzador-comun');

(async () => {
    let url = process.argv[2];
    let server = null;
    if (!url) {
        const port = Number(process.env.PORT) || 3999;
        url = `http://localhost:${port}/`;
        server = await ensureServer(port);
        console.log(`▶️  Abriendo vista MÓVIL de Buscalopas (390x844) en ${url} ...`);
        console.log('   Cierra la ventana del navegador o pulsa Ctrl+C para volver.');
    }
    const stop = () => { if (server) { try { server.kill(); } catch (_) {} } };
    process.on('exit', stop);
    process.on('SIGINT', () => process.exit(0));

    const browser = await chromium.launch({ headless: false });
    browser.on('disconnected', () => { console.log('👋 Navegador cerrado.'); process.exit(0); });
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2
    });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    // Mantener el proceso vivo hasta que se cierre la ventana del navegador.
    await new Promise(() => {});
})().catch(e => {
    console.error('No se pudo abrir la vista móvil: ' + e.message);
    process.exit(1);
});
