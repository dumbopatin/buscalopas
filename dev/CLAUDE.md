# dev/ — herramientas (no se publica)

Todo con `cd dev && npm run <script>`:

| Script | Qué hace |
|---|---|
| `jugar` | Servidor local (server.js :3000) + navegador + IP Wi-Fi + QR (túnel si hay cloudflared). OJO: usa el Supabase REAL de config.js. |
| `movil` | Chromium 390x844 táctil con el juego. |
| `test-lopa` | Suite principal Playwright (55 checks; backend mockeado). |
| `test-sql` | Prueba `supabase-seguridad.sql` en PostgreSQL local (PGlite). |
| `test-e2e` | Juego real contra Supabase local blindado (pglite-supabase.js). |
| `probar-seguridad` | Juego en :4100 contra COPIA local de los datos reales + blindaje (`-- --demo` sin copiar). |
| `capturas` | 27 pantallas × 6 tamaños → `capturas/` + `informe.json` (solapes, táctiles pequeños, errores JS). `VIEWS=mobile ONLY=menu,tienda`. |
| `imagenes` | Reduce/recomprime img/ (`-- --aplicar`). |
| `balance` | Chequeo de precios/dificultad. |
| `deploy` | Publica HEAD en Netlify (solo archivos del juego). Requiere `netlify login`. |

Otros: `server.js` (backend local con datos en *.json, ignorados), `setup-lucifer.js` (crear/cambiar contraseña de Lucifer vía RPC), `cleanup-db.js` (lista filas a borrar; el borrado real va por SQL Editor), `supabase.sql` (esquema), `supabase-seguridad*.sql` (blindaje + rollback).

Tests: `addInitScript` debe ignorar iframes (`window.top !== window`): el juego abre un iframe oculto al guardar contraseña.
