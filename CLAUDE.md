# Buscalopas

Buscaminas "Cyber-Lopera" en español (PC + móvil). Web estática en Netlify
(buscalopas.netlify.app) + Supabase. Repo público: github.com/dumbopatin/buscalopas (master).
Versión en `config.js` → `APP_VERSION`.

## Reglas del dueño
- **Git**: commit/push SOLO cuando lo pida. Commits en `master`, mensajes en español.
- **Publicar**: SOLO cuando lo pida: `cd dev && npm run deploy` (publica el último commit; Netlify NO está conectado a GitHub a propósito).
- Hablar en español. No borrar usuarios reales de Supabase.
- Documentación: mantener estos CLAUDE.md cortos; el detalle va en `dev/docs/`.

## Estructura
- Raíz = lo que se publica: `index.html`, `style.css`, `game.js` (todo el juego, estado global), `textos.js` (textos editables), `config.js`, `pwsave.html`, `_headers`, `vendor/`, `img/`, `audio/`.
- `dev/` = herramientas, tests y servidor local (no se publica). Ver `dev/CLAUDE.md`.
- `dev/docs/` = detalle bajo demanda: `juego.md` (mecánicas + mapa de funciones), `supabase.md` (backend y seguridad), `ia-sprites.md`, `textos.md`, `historico-2026-08.txt`.

## Entorno (Windows)
Node en `C:\Program Files\nodejs` (añadir al PATH en shells de herramientas si falta). WSL solo para la IA de sprites.

## Claves que rompen cosas si se olvidan
- **Móvil = `isMobileView()`** (game.js) y la MISMA media query en style.css: `(max-width: 768px), (hover: none) and (max-width: 1100px), (hover: none) and (max-height: 520px)`. Escritorio: `(min-width: 769px) and (hover: hover), (min-width: 1101px) and (min-height: 521px)`. Si se toca una, tocar las dos.
- `body.in-game` se pone en `startGame()` / se quita en `showMenu()`.
- Supabase está **blindado** (o pendiente de aplicar `dev/supabase-seguridad.sql`): el cliente NO escribe tablas, usa `sbRpc('bl_*')` con el hash de la contraseña (`getPassHash`). Ver `dev/docs/supabase.md`.
- Tras tocar UI/lógica: `cd dev && npm run test-lopa` y `npm run capturas` (revisar `dev/capturas/`).
