# Supabase: backend y blindaje

## Cómo funciona
- Producción = Netlify + Supabase (plan gratuito; se pausa si no hay actividad: lo evita
  `.github/workflows/supabase-keepalive.yml` cada 3 días; GitHub lo desactiva tras 60 días sin commits).
- Tablas: `scores` (jugador: score=cartera, total, stats jsonb, pass=bcrypt), `friendships`,
  `friend_requests`, `chat_messages`, `chat_pings`, `suggestions`, `notes` (sin uso).
- `initSupabase()` hace un HEAD a `scores`; si no responde, el juego usa `dev/server.js` (/api) o localStorage.
- Cliente: lecturas públicas con `.from().select()`; TODA escritura y los chats privados con
  `sbRpc('bl_*', {..., p_pass: getPassHash(nombre)})`. Error `28000` = contraseña no válida →
  `handleAuthFailure()` la vuelve a pedir. El hash vive en localStorage (`buscalopas_passhash_<nombre>`).
- Realtime: `chat_messages` (solo avisos de Lucifer son legibles) y `chat_pings` (aviso de mensaje
  privado sin texto, filtrado por `user_to`); si no hay realtime, polling cada 10s.

## Estado del blindaje
**APLICADO en producción el 01/12/2026** (15:32) junto con el deploy del commit 01b7106.
Copia previa de las tablas: `C:\Users\ed\Proyectos\2026\Buscalopas-copias\` (fuera del repo).
Tests: `npm run test-sql`, `test-e2e`; prueba manual: `probar-seguridad -- --demo`.
Los pasos de abajo quedan como referencia (o para otro proyecto de Supabase).

## Qué arregla

Hasta ahora la clave pública de Supabase (está en `config.js` y en la web, la
puede ver cualquiera) permitía:

- leer el hash de la contraseña de todos y **entrar en cualquier cuenta**;
- cambiar el dinero, el total o las estadísticas de **cualquier jugador**;
- leer **todos los chats privados**;
- borrar amistades, crear solicitudes falsas y **escribir avisos como Lucifer**;
- leer el buzón de sugerencias.

Con el blindaje:

- Las contraseñas se guardan con **bcrypt** dentro de la base de datos y nunca
  salen de ella. Nadie tiene que cambiar su contraseña: el juego sigue mandando
  el mismo hash de siempre y el servidor lo comprueba.
- Todo lo que escribe el juego pasa por funciones `bl_*` que **comprueban la
  contraseña en el servidor**.
- Los chats privados solo los leen sus dos participantes. Los avisos de Lucifer
  siguen siendo públicos y solo Lucifer los escribe.
- Sugerencias: cualquiera las envía, solo Lucifer las lee.

## Archivos

| Archivo | Para qué |
|---|---|
| `dev/supabase-seguridad.sql` | La migración. Idempotente: se puede ejecutar más de una vez. |
| `dev/supabase-seguridad-rollback.sql` | Deshacerlo todo (por si acaso). |
| `dev/test-supabase-sql.js` | `npm run test-sql`: prueba la migración en un PostgreSQL local (34 comprobaciones). |
| `dev/test-supabase-e2e.js` | `npm run test-e2e`: el juego real contra un Supabase local blindado (14 comprobaciones). |
| `dev/pglite-supabase.js` | El "Supabase de mentira" que usan los tests. Nada sale del PC. |

## Pasos (unos 10 minutos)

La base de datos y el juego tienen que cambiar **a la vez**: el juego nuevo no
funciona con la base de datos vieja ni al revés. Hazlo seguido, sin pausas.

1. **Copia de seguridad.** En Supabase: *Table Editor* → `scores` → *Export* →
   *Export to CSV*. Lo mismo con `chat_messages`. (El plan gratuito no tiene
   copias automáticas; la migración además guarda las contraseñas antiguas en
   la tabla privada `scores_pass_backup`.)
2. **Código listo.** Commit y push de los cambios (el deploy publica el último
   commit).
3. **Aplicar el SQL.** Supabase → *SQL Editor* → *New query* → pega el
   contenido de `dev/supabase-seguridad.sql` → *Run*. Debe terminar sin errores.
4. **Publicar el juego** justo después:

   ```powershell
   cd dev; npm run deploy
   ```

5. **Probar** en https://buscalopas.netlify.app: entra con tu cuenta, juega
   una partida, manda un mensaje por el chat.
6. **Cambiar la contraseña de Lucifer.** El repositorio es público y la
   contraseña por defecto (`lucifer`) aparece en él:

   ```powershell
   cd dev; $env:LUCIFER_OLD_PASS="contraseña-actual"; $env:LUCIFER_PASS="una-nueva-larga"; node setup-lucifer.js
   ```

## Qué notarán los jugadores

- Quien tenga la sesión abierta verá **una vez** el mensaje *"Por seguridad,
  vuelve a poner tu contraseña"*. Al ponerla, todo sigue igual (su dinero y
  sus amuletos están en la base de datos y en su navegador).
- Los invitados (sin contraseña) no notan nada.

## Si algo va mal (rollback)

1. Supabase → *SQL Editor* → ejecuta `dev/supabase-seguridad-rollback.sql`.
2. Vuelve a publicar la versión anterior del juego:

   ```powershell
   git revert <commit-del-blindaje>; git push; cd dev; npm run deploy
   ```

El rollback recupera las contraseñas de antes. Quien la haya cambiado después
tendrá otra vez la antigua.

## Lo que sigue sin estar protegido (y por qué)

- **Cuentas de invitado** (sin contraseña): no tienen ningún secreto, así que
  cualquiera puede escribir en ellas, igual que antes. Para protegerse, basta
  con crear contraseña.
- **Trampas con tu propia puntuación**: el juego calcula las ganancias en el
  navegador, así que alguien con conocimientos puede inflar SU propio dinero.
  Evitarlo exigiría mover la lógica de la partida al servidor.
- **Quién habla con quién**: las amistades y los avisos de "mensaje nuevo"
  (`chat_pings`, sin el texto) siguen siendo visibles. El contenido de los
  mensajes no.
- **Fuerza bruta de contraseñas**: cada intento cuesta ~20 ms en el servidor
  (bcrypt), pero no hay límite de intentos. Contraseñas largas = seguras.
