# Pendientes

Trabajo por hacer en ONDA. Cada elemento conserva su código (`P-01`) para citarlo en commits y en la [bitácora](BITACORA.md). Los hallazgos salen de leer el código el 19 de diciembre de 2026; salvo que se indique, no se han reproducido en un teléfono.

## Espera una decisión del usuario

| Código | Qué se necesita |
|---|---|
| D-02 | Si se pueden eliminar las dependencias y el código sin uso de P-07. |
| D-03 | Qué límites de peticiones se quieren en las rutas de P-03, para no frenar el uso normal. |
| D-05 | Cuándo publicar las correcciones de YouTube (`[apk-test]` o `[apk]`) y desplegar el servidor. Hasta entonces, los teléfonos siguen con las identidades que cortan el audio y el falso aviso de bloqueo. |
| D-06 | Si se revisa en Sonora qué pasa cuando una identidad de YouTube corta los enlaces. Está en el [diagnóstico](DIAGNOSTICO-YOUTUBE.md#hallazgo-en-sonora). |
| D-07 | ~~Aleatorio unificado en ONDA Test (21-dic): en Playlist y Tus me gusta los modos se eligen desde el aleatorio junto al play; en álbum, mix, descargas y DJ, con el botón único con menú. Falta decidir si pasa a la app oficial y a la web: añadir `"android"` / `"web"` en `PlaylistModeBar` y `ShuffleToggle`.~~ **Hecho (24-dic):** pasó a la app oficial; la web no cambia. |
| D-08 | Si la web de PC se despliega desde una rama propia de spotv3 (por ejemplo `web`) que solo avance con un commit `[web]`. Sería un segundo freno, además de `OnlyOn`, para que nada de pruebas llegue al PC. Hoy spotv3 `master` incorpora todo `main`. |
| ~~D-10~~ | Hecho (23-dic): avisos de mensajes con WorkManager, sin FCM (cada 15 min; cada 2 min la media hora después de salir de ONDA). |
| ~~D-13~~ | Hecho (24-dic): el duelo del Jam y la playlist en común están en spotv3 (`fc2ff54`, Vercel en verde). La ruta del Jam de spotv3 sigue sin la comprobación de origen que sí tiene onda-music; no se tocó. |
| D-11 | ~~Panel de la cuenta y arrastrar el reproductor (23-dic, solo ONDA Test). Si el usuario confirma que va bien, pasarlo a la app oficial: añadir `"android"` en `ACCOUNT_DRAWER_CHANNELS` y `PLAYER_DRAG_CHANNELS`. Nunca a la web.~~ **Hecho (24-dic):** pasó a la app oficial; la web no cambia. |
| D-13 | ~~Cookies de YouTube en el servidor. **Configuradas y funcionando** desde el 28-dic: YouTube ya no pide «confirma que no eres un bot». **Pero el servidor sigue sin entregar audio completo.** Con `youtubei.js` el descifrado funciona, pero YouTube corta el audio de `WEB_REMIX` sin token PO (403 después del principio en 2 de 3 canciones), y analizar el reproductor tarda unos 30 s. Opciones para el usuario: generar tokens PO (BotGuard), trabajo largo y frágil, o aceptar que el servidor no sirve de respaldo de audio ([diagnóstico](DIAGNOSTICO-YOUTUBE.md)).~~ **Decidido (28-dic):** se deja así; no se generan tokens PO. La sesión queda configurada y el servidor no sirve de respaldo de audio para esas canciones. |
| D-12 | Samsung S25: «todo se ve sobrepuesto». No se reprodujo en 320–384 px con letra al 110 %; solo se corrigió el campo de DJ Livi. Hace falta una captura del S25 (y saber si tiene «zoom de pantalla» o letra grande) para encontrar la pantalla exacta. |
| D-09 | ~~Mix nuevo (21-dic, solo ONDA Test). Incluye el editor de `MixEditor` (línea verde, hojas deslizables, capas dibujadas, rejilla y minimapas), los presets y efectos nuevos con reverberación, la velocidad por canción, las recomendaciones y la «Transición en directo» grande. Cuando el usuario lo pruebe, decidir si pasa a la app oficial: añadir `"android"` en `PlaylistMixPanel`, `TransitionEditor` y `NowPlayingPanel`. En el editor clásico se filtran a propósito los presets y volúmenes nuevos (`CLASSIC_PRESETS`, `CLASSIC_VOLUMES`).~~ **Hecho (24-dic):** pasó a la app oficial; la web no cambia. |

## Prioridad alta

### P-10. El respaldo `NativeYoutube.audio` no funciona

Prueba `ANDROID`, que responde sin enlaces directos, y `TVHTML5`, que recibe «confirma que no eres un bot». Son dos peticiones perdidas por cada fallo. Solo se probó desde una red.

**Arreglo:** confirmarlo en datos móviles y quitarlo.

## Prioridad media

### P-11. Peticiones a YouTube que se pueden ahorrar

- Las búsquedas de `NativeYoutube` van sin `visitorData`.
- ~~ONDA precarga las cuatro canciones siguientes y la anterior~~: desde el 23-dic, las dos siguientes y la anterior (3 en total).

Medir en un teléfono cuántas peticiones hace cada canción antes de cambiar nada. Cuando YouTube responde «bot» a la ruta rápida, el extractor completo debe seguir intentándolo, porque lo hace con una identidad nueva.

### P-03. Rutas sin límite de peticiones

No usan `checkRateLimit`: `yt/search`, `spotify/*`, `auth/login`, `lyrics`, `lab/weather`, `music-sync`, `mail/audio`, `mail/preview` y `mail/voice-note`. Tampoco las lecturas de `jam` y `wrapped-party`. Depende de D-03.

## Prioridad baja

### P-07. Código y dependencias sin uso

- Ningún archivo importa `next-auth`, `@auth/drizzle-adapter`, `bcryptjs` ni `dotenv`.
- `src/lib/mobile-cors.ts` solo se usa en una prueba.
- Solo `drizzle.config.ts` apunta a `src/db/schema.ts`, y sus ocho tablas no coinciden con las tres en uso.

Depende de D-02.

### P-09. Archivos demasiado grandes

Los seis mayores están en [ARCHITECTURE.md](ARCHITECTURE.md#puntos-delicados). Dividirlos por partes, con las pruebas en verde antes y después, y solo cuando una tarea ya los toque.

## Ideas para las rondas nocturnas

- Medir en un teléfono cuánto tarda en sonar la primera canción, con el registro de diagnóstico, y compararlo con la versión de `main`. El autor nota la app más lenta; en el código solo se encontró la comprobación de identidad (ver la bitácora del 21-dic).

## Resuelto

- **Fallos que reportó el autor de ONDA** (21 de diciembre de 2026), corregidos en `neutron` y pendientes de probar en un teléfono: tirón entre canciones con crossfade, buscador de Descargas que tocaba otra canción, DJ que usaba la cola actual o creaba listas vacías, textos negros y la comprobación de identidad que podía frenar cada arranque. Detalle en la bitácora. Queda D-07.
- **Botones táctiles pequeños** (21 de diciembre de 2026): la utilidad `tap` da 44 px de zona táctil a 22 botones de 24–32 px sin cambiar cómo se ven.
- **D-01 · Tarea principal** (19 de diciembre de 2026): averiguar por qué ONDA recibe la restricción de YouTube y Sonora no. Está en el [diagnóstico](DIAGNOSTICO-YOUTUBE.md).
- **Falso aviso de bloqueo por edad** (19 de diciembre de 2026): corregido en `neutron`. Falta publicarlo (D-05).
- **P-01 · Cerrar sesión en Android no borraba la cookie** (20 de diciembre de 2026): faltaba la ruta `POST` y el borrado salía sin `SameSite=None; Secure`, así que el WebView lo habría descartado. Corregido en `neutron`. Llega a los usuarios cuando se despliegue el servidor; no hace falta un APK nuevo.
- **P-02 · Enlaces de audio caducados** (20 de diciembre de 2026): el servidor ya respeta `fresh=1` y `quality`, y no reparte un enlace si puede caducar mientras la web lo guarda. Corregido en `neutron`. Llega a los usuarios cuando se despliegue el servidor.
- **P-04 y P-05 · Origen de las peticiones** (20 de diciembre de 2026): las acciones de Jam y Wrapped en grupo rechazan peticiones de otras webs, y los orígenes de la app viven en una sola lista, en `cors.ts`. Corregido en `neutron`.
- **P-06 · Caché de tokens de Spotify** (20 de diciembre de 2026): cada sesión se identifica con un hash de su valor completo, y la caché guarda 500 como máximo.
- **P-12 · Modo aleatorio lento** (20 de diciembre de 2026): mezclar 4000 canciones de un artista pasó de 873 a 402 ms en el PC, con el mismo resultado. El tiempo crece en proporción a las canciones. Falta medirlo en un teléfono.
- **Identidades de YouTube que cortan el audio** (20 de diciembre de 2026): ONDA las detecta y las cambia, en Android y en el servidor. Corregido en `neutron`. Falta publicarlo (D-05).
- **Sonaba otra canción del mismo disco** (20 de diciembre de 2026): pasaba con canciones que se llaman como su álbum, en la web y en Android. Además, la web no restaba puntos a reacciones ni tutoriales. Las dos puntúan ya igual. Corregido en `neutron`. Falta publicarlo (D-05).
- **Radio vacía durante una hora** (20 de diciembre de 2026): si YouTube fallaba, el servidor guardaba la lista vacía y la repartía a todos. Ahora solo guarda listas con canciones. Corregido en `neutron`. Llega a los usuarios cuando se despliegue el servidor (D-05).
- **La copia en la nube dejaba de funcionar con mucha música** (20 de diciembre de 2026): un historial lleno y muchas playlists superaban el límite del servidor, que lo rechazaba todo. Ahora viaja lo más reciente que cabe y no se borra nada. Corregido en `neutron`. Hace falta publicar el APK y desplegar el servidor (D-05).
- **Letras a medio traducir** (20 de diciembre de 2026): una línea que fallaba quedaba guardada en el idioma original, y si la letra cambiaba de proveedor las traducciones salían descolocadas. Corregido en `neutron`. Hace falta publicar el APK y desplegar el servidor (D-05).
- **P-08 · Documentación antigua** (20 de diciembre de 2026): el README y las guías explican que los APK se publican en Releases, y `.env.example` incluye las variables que faltaban.

- [x] ~~**Web (spotv3): Wrapped Party.**~~ Hecho el 2026-12-22 con permiso del usuario: en spotv3 `master` (d563556) entraron solo `PartyAppJump`, `buildPartyAppIntentUri`, la página `/party/[code]` y `assetlinks.json` con ONDA Test. No se incorporó el resto de `main`. El `assetlinks.json` desplegado ya lista los dos paquetes (comprobado con curl desde el PC del usuario).
