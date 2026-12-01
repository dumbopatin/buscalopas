# Juego: mecánicas, UI y mapa de funciones

Leer solo cuando se toque la lógica o la UI correspondiente. Funciones en `game.js` (buscar por nombre).

## Partida
- Tableros 9/14/18 (14 y 18 se compran: `board15`/`board20` en `lopa.owned`). Dificultad = `ratio-segundos`: `0.06-180` Fácil, `0.10-120` Media, `0.14-60` Difícil. Solo modo `classic` (turulos/hybrid 🔒).
- Minas = "papela"; celda "spiz" (+20% tiempo, bonus si no se gasta); turulos = banderas (clic derecho; táctil: pulsación larga `LP_MS` 420ms en CUALQUIER pantalla táctil, con respaldo `contextmenu`; `lpHandled`/`lpFiredCell` evitan dobles).
- Modo LUCIFER con ≤20% de tiempo: turulos ×2·(1+0.5·nivel). Contar/recargar/avisar solo la 1ª entrada por partida (`luciferEnteredThisGame`).
- Dinero al ganar: tiempo restante × mult × 0.1 + amuletos/mejoras + turulos correctos + spiz guardado. Al perder solo turulos. Usa `gameCorrectTurulos` (de la partida).
- Abandonar (Menú, Reiniciar a mitad, logout) = derrota sin dinero: `abandonGame()`.
- Tamaño de casilla: `boardCellSize()` (ancho y, en PC y móvil horizontal, también alto). Móvil vertical: el 18x18 hace scroll.

## LopAmuletos / tienda / iPod
- Positivos: rizao, subidon, iman, vidente, papu, rastreador. De carga: milagro, ultimobaile (+vidente, subidon en `lopa.charges`). Negativos: mala, sombra, gafe. Reliquias: dragon, syntek, nword, charlie. `ALL_AMULETS` se construye con `Object.assign`.
- Subidón: máx 1 carga, recarga cada 3 victorias (`SUBIDON_RECHARGE_EVERY`), +10s al entrar en Lucifer.
- Syntek: inmunidad 3s, 1 vez por partida, solo si suena "Duele el Amor". Dragón: +50€ cada 10 partidas (`relicGames`; reiniciar sin jugar no suma: `relicCountedNoMove`).
- Tienda = Dragon Narco: stock diario por PRNG de fecha (`getTodayStock`), essentials, reliquias (requieren iPod 666€).
- iPod: `IPOD_TRACKS`; canciones nuevas con toast en cadena tras "Comprado" (`checkIpodTrackUnlocks`).
- HUD: PC = una fila con scroll horizontal + botón "Lopamuletos ▾"; móvil = solo FIJADOS (máx 4, `lopa.pinned`) + panel con todos.

## Persistencia
- `statsData` (normalizeStats sanea TODO lo que viene de la BD: números con `safeNum`, `by` con `normalizeBy`).
- Al cargar se fusiona la config local sobre la del servidor (`mergeConfigIntoServer` en `loadStats`).
- Backend: Supabase; sin él, `dev/server.js` (/api) o localStorage. Detalle en `supabase.md`.

## Usuario de pruebas "Lucifer"
Cartera 1M, todo desbloqueado (`applyDeityBoost`), oculto del ranking. Manda avisos a todos (`BROADCAST_KEY '__avisos_lucifer__'`) y lee el buzón de sugerencias.

## UI: decisiones deliberadas
- Resultado: tarjeta flotante arrastrable en PC; en móvil fija a 30vh.
- Móvil: HUD 2 filas; Amigos/Chat/Ranking = círculos de icono abajo; avisos (toast) abajo en partida; tienda = globo fijo con stock scrolleable; teclado → `.kb-open`.
- PC: en partida se ocultan el título grande y la flecha ◀; modales por encima del HUD (z 2650).
- Clic en el título del HUD = cerrar todo y volver al menú.

## Mapa de funciones (por área)
- Config: `SHOP_WINS_REQ`, `SUBIDON_RECHARGE_EVERY`, `SYNTEK_IMMUNITY_MS`, `IPOD_TRACKS`, `SHOP_LOGIC`.
- Amuletos: `buildAmulet`, `amuletUnlocked`, `checkAmuletUnlocks`, `amuletProgress`, `isAmuletActive`, `toggleAmulet`, `renderHudAmulets`, `renderHudAmuletsPanel`, `openAmuletModal`.
- Persistencia: `normalizeStats`, `loadStats`, `saveStats`, `mergeConfigIntoServer`, `pushStats`, `pushPlayerData`, `pushWalletExact`.
- Partida: `startGame`, `initGame`, `handleReveal`, `handleTurulo`, `winGame`, `abandonGame`, `showMenu`, `enterLuciferState`, `exitLuciferState`, `commitPlayTime`, `settleGameCounters`.
- Reliquias: `dragonRelicReady`, `syntekRelicReady`, `positionRelicButton`, `useRelicDragon`, `useRelicSyntek`.
- Tienda/iPod: `renderShop`, `buyShopItem`, `buyIpod`, `openShopModal`, `checkIpodTrackUnlocks`, `selectIpodTrack`.
- Usuario: `confirmUser`, `doCreatePassword`, `openChangePassModal`/`confirmChangePassword` (🔑 en el desplegable, solo con sesión; llama al RPC sin `sbRpc` para que una contraseña actual mal no cierre la sesión), `doLogout`, `closeAllModals`, `openUserModal`, `handleAuthFailure`.
- Escape: `handleEscapeKey` cierra una cosa por pulsación (globo > desplegable > dragón > aviso > modal más alto > paneles); respeta el login obligatorio.
- Chat/amigos: `loadChat`, `sendChatMessage`, `sendBroadcastMessage`, `loadFriends`, `postFriendAction`, `startRealtime`, `handleRealtimePing`.
- Móvil: `isMobileView`, `closeMobilePanels`, `initKeyboardDetect`, `initMobileLongPress`, `applyBoardCellSize`.

## Pendientes / ideas
Sprites de LopAmuletos: `textos.js` ya referencia `img/amulets/<id>.png` (11) y `syntek.jpg`, que aún NO existen (404; se ve el emoji). Crearlos (ver `ia-sprites.md`) y pasar `npm run imagenes -- --aplicar`.
SFX de notificaciones; balance primera compra; rediseño visual; multijugador, lista de reproducción, lobbies.
