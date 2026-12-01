// Buscalopas — publica el juego en Netlify (buscalopas.netlify.app).
// Uso:  cd dev && npm run deploy
//
// Publica EXACTAMENTE lo que hay en el último commit (git archive HEAD), solo
// los archivos del juego: nunca dev/ ni cambios sin commitear. Así lo que está
// en la web siempre corresponde a un commit concreto.
// Requisitos: netlify-cli (npm install -g netlify-cli) y haber hecho
// `netlify login` una vez en este PC.
const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SITE_ID = '1d54bf65-79c7-4b6e-ab3f-4733ab128c27'; // buscalopas.netlify.app
const SITE_FILES = ['index.html', 'style.css', 'game.js', 'config.js', 'textos.js', 'pwsave.html', '_headers', 'vendor', 'img', 'audio'];
const ROOT = path.join(__dirname, '..');
const git = cmd => execSync(`git ${cmd}`, { cwd: ROOT, encoding: 'utf8' }).trim();

// Avisar de cambios sin commitear en los archivos del juego (NO se publican).
const dirty = git(`status --porcelain -- ${SITE_FILES.join(' ')}`);
if (dirty) {
    console.log('⚠️  Hay cambios SIN COMMITEAR en archivos del juego; NO se publicarán:');
    console.log(dirty.split('\n').map(l => '   ' + l).join('\n'));
}

const commit = git('log -1 --format=%h');
const subject = git('log -1 --format=%s');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'buscalopas-deploy-'));
try {
    // git archive saca los archivos tal cual están en el commit (finales LF).
    const tar = path.join(out, 'site.tar');
    // Solo lo que existe en ese commit (p.ej. _headers antes de commitearlo).
    const inHead = new Set(git('ls-tree --name-only HEAD').split(/\r?\n/));
    const files = SITE_FILES.filter(f => inHead.has(f));
    execSync(`git archive -o "${tar}" HEAD ${files.join(' ')}`, { cwd: ROOT });
    const dir = path.join(out, 'site');
    fs.mkdirSync(dir);
    execSync(`tar -xf "${tar}" -C "${dir}"`);

    console.log(`🚀 Publicando ${commit} "${subject}" en buscalopas.netlify.app ...`);
    const r = spawnSync('netlify', ['deploy', '--prod', '--no-build', '--dir', dir, '--site', SITE_ID,
        '--message', `${commit}: ${subject}`.slice(0, 200)], { stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) {
        console.error('❌ El deploy ha fallado. ¿Está instalado netlify-cli y hecho `netlify login`?');
        process.exitCode = 1;
    }
} finally {
    fs.rmSync(out, { recursive: true, force: true });
}
