// optimizar-imagenes.js — Reduce las imágenes del juego al tamaño con el que
// realmente se muestran (x2 para pantallas retina) y las recomprime en JPEG.
// Usa el Chromium de Playwright (no hace falta instalar nada más).
//
// Uso:  cd dev && npm run imagenes          (solo informa: qué ganaría)
//       cd dev && npm run imagenes -- --aplicar   (sobrescribe los .jpg)
// Solo sobrescribe si el resultado pesa MENOS que el original. Las imágenes
// originales siguen en el historial de git por si hiciera falta recuperarlas.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const IMG = path.join(__dirname, '..', 'img');
// Lado mayor máximo (px) por imagen, según dónde se ve en el juego.
const MAX = {
    'papela.jpg': 360,              // casillas (≤52px), popups
    'spiz.jpg': 480,                // casillas, popups y avisos
    'turulo.jpg': 256,              // casillas y contador
    'ipod.jpg': 600,                // iPod (~220px de ancho)
    'dragon.jpg': 820,              // tienda y vista ampliada del dragón
    'amulets/dragon.jpg': 820,
    'amulets/kirk.jpg': 420,        // círculos de reliquia y su visor
    'amulets/ye.jpg': 420,
    'buscalopas_cyber.jpg': 640     // icono, favicon y previsualización al compartir
};
const QUALITY = 0.84;

(async () => {
    const apply = process.argv.includes('--aplicar');
    const browser = await chromium.launch();
    const page = await browser.newPage();
    let before = 0, after = 0;
    for (const [rel, max] of Object.entries(MAX)) {
        const file = path.join(IMG, rel);
        if (!fs.existsSync(file)) { console.log(`  (no existe) ${rel}`); continue; }
        const src = fs.readFileSync(file);
        const out = await page.evaluate(async ({ b64, max, q }) => {
            const img = new Image();
            img.src = 'data:image/jpeg;base64,' + b64;
            await img.decode();
            const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
            const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            const ctx = c.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, w, h);
            const url = c.toDataURL('image/jpeg', q);
            return { w, h, ow: img.naturalWidth, oh: img.naturalHeight, b64: url.split(',')[1] };
        }, { b64: src.toString('base64'), max, q: QUALITY });
        const buf = Buffer.from(out.b64, 'base64');
        const better = buf.length < src.length;
        before += src.length;
        after += better ? buf.length : src.length;
        console.log(`${better ? (apply ? '✅' : '➡️ ') : '= '} ${rel.padEnd(24)} ${out.ow}x${out.oh} ${Math.round(src.length / 1024)}KB  ->  ${out.w}x${out.h} ${Math.round(buf.length / 1024)}KB`);
        if (apply && better) fs.writeFileSync(file, buf);
    }
    await browser.close();
    console.log(`\nTotal: ${Math.round(before / 1024)}KB -> ${Math.round(after / 1024)}KB ${apply ? '(aplicado)' : '(simulación; usa --aplicar)'}`);
})().catch(e => { console.error(e); process.exit(1); });
