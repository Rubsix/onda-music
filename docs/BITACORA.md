# Bitácora

Registro del trabajo en ONDA, lo más reciente arriba. Cada entrada dice qué se hizo, cómo se comprobó y qué sigue. Lo que falta por hacer vive en [PENDIENTES.md](PENDIENTES.md).

Formato de una entrada:

```markdown
## AAAA-MM-DD · Título corto

**Hecho:** qué cambió y por qué.
**Comprobado:** comandos y resultado real.
**Sin comprobar:** lo que no se pudo probar y el motivo.
**Sigue:** el próximo paso.
```

## 2026-12-28 · Bloqueos de YouTube: reintento con otra identidad

**Pedido del usuario:**

- En el wifi de un familiar, la app avisó de que YouTube bloqueaba la red.
- Quiere que siga sonando la canción que eligió.

**Hecho:**

- `adb` instalado en el PC (`C:\Users\user\platform-tools`). El registro del teléfono no conservaba el momento del bloqueo.
- Ante un rechazo de «bot», la app repite la canción una vez con una identidad nueva antes de dar la red por bloqueada (`retryWithNewIdentity`, dentro del tope `identityChanges`).
- La espera tras un bloqueo baja de 15 a 3 minutos.
- Pruebas Java nuevas: `RequestBudgetTest`, con el reintento respetando el tope y la espera de 3 minutos. Solo corren en CI.

**Visto:** el teléfono tenía ONDA Test 1.1.238 y la oficial 1.1.240.

**Corrección (fallan descargas tras 1.1.251):**

- El reintento gastaba el tope `identityChanges` (4 por minuto, 20 por hora), el mismo que usa la comprobación de enlaces cortados. En una tanda de descargas se agotaba y saltaba `403 probe`.
- Ahora el reintento tiene su propio tope, `identityRetries` (1 por minuto, 6 por hora).
- Con la red ya frenada no se reintenta, para no doblar las peticiones durante un bloqueo.
- No se confirmó con el registro del teléfono, que no estaba conectado.

**Historial de bloqueos (después, aceptado por el usuario):**

- `AudioEvents.java` guarda en el teléfono los últimos 40 rechazos, reintentos y frenadas: hora, tipo de red (wifi, datos o VPN) y motivo de YouTube. Nunca guarda enlaces, identidades ni el nombre de la red.
- Se ve en Ajustes del servidor, en «Historial de rechazos de YouTube», debajo del diagnóstico. Se lee con el método nuevo del plugin `audioEvents`.
- `AudioEventsTest` pasó localmente (javac con stubs de Android). `vitest` completo: 1437 pruebas.

## 2026-12-28 · YouTube: servidor, prueba de estrés y clientes que ya no sirven

**Pedido del usuario:** terminar los pendientes del diagnóstico de YouTube.

**Hecho y comprobado** (detalle en [DIAGNOSTICO-YOUTUBE.md](DIAGNOSTICO-YOUTUBE.md)):

- **Servidor:** la ruta desplegada de `spotv3` está bloqueada como bot en 2 de 3 canciones. Las cookies quedan como decisión pendiente (D-13).
- **Estrés:** 50 canciones a 8 por minuto desde la red de casa, todas con audio y sin bloqueo.
- **Clientes:**
  - `ANDROID`, `TVHTML5` y `MWEB` ya no dan enlaces, y `WEB_EMBEDDED_PLAYER` responde «no disponible».
  - El respaldo nativo pasa a `VISIONOS` con la identidad guardada.
  - La ruta del servidor y `mail-audio` dejan de usar `android`.
- **Pruebas:** `vitest` completo (1430), lint y tipos en verde. `NativeYoutubeVisitorTest` es nueva y solo corre en CI.

**Después, con el permiso del usuario:**

- Las cookies del servidor van por `YOUTUBE_COOKIES`: `youtube-cookies.ts`, una fase con sesión en `/api/yt/audio` y pruebas de la firma y de que la cookie no se filtre.
- Se desplegó en spotv3 `9fc16a6`, que solo lleva la fase con sesión. Allí sigue la ruta antigua, todavía con `android`.
- Falta que el usuario configure la variable en Vercel; la verificación queda pendiente (D-13).

## 2026-12-24 · Panel de la cuenta, arrastrar el reproductor, Mix nuevo y aleatorio en la oficial

**Pedido del usuario:**

- Llevar a la oficial lo que faltaba de ONDA Test: el panel de la cuenta, arrastrar el reproductor, el Mix nuevo y el aleatorio unificado.
- Que salga en una sola actualización y con las mismas notas que la 1.1.238.

**Hecho:**

- Se añadió `"android"` a `ACCOUNT_DRAWER_CHANNELS`, a `PLAYER_DRAG_CHANNELS` y a los `OnlyOn` de `CollectionControls`, `ui.tsx` y `NowPlayingPanel`.
- `PlaylistMixPanel` y `TransitionEditor` ahora usan `channel !== "web"`.
- El panel de la cuenta muestra «Extras» en la oficial (`useLabAccess`).
- La web no cambia.

**Comprobado:**

- `vitest` completo (1430 pruebas), lint y tipos en verde.
- Se publicó como **ONDA Android 1.1.240** (`a02d45e`), con las mismas notas que la 1.1.238.

## 2026-12-24 · App oficial 1.1.238

**Pedido del usuario:** después de probar ONDA Test 1.1.236, publicar la versión oficial.

**Hecho:**

- Se subió a `main` el commit `c5c9588`, con `[apk]` y las notas que aprobó el usuario (1159 bytes, sin la línea de YouTube).
- El CI publicó **ONDA Android 1.1.238**, la primera oficial desde la 1.1.135. Incluye todo lo de ONDA Test hasta la 1.1.236.
- Se añadió `tests/lab-graduation.test.ts`. Comprueba que cada nombre de `GRADUATED_LAB_CARDS` corresponde a una tarjeta del Laboratorio y que el visualizador y «Audífonos y carro» siguen solo en ONDA Test.

**Siguen solo en ONDA Test:**

- El panel de la cuenta y arrastrar el reproductor (D-11).
- El Mix nuevo (D-09) y el aleatorio unificado (D-07).
- El visualizador y «Audífonos y carro».

**Comprobado:**

- CI de la rama y de `main` en verde.
- La release `android-238` existe y no está marcada como de prueba.

## 2026-12-24 · Funciones del Laboratorio a la app oficial

**Pedido del usuario:**

- Llevar a la oficial 24 funciones del Laboratorio, cada una en su sitio cuando lo tenga.
- Corregir el clip, permitir elegir qué parte de la letra compartir, ampliar los años de la máquina del tiempo y añadir más gestos.

**Hecho:**

- **Reparto por canal** (`lab/flags.ts`):
  - `useLabAccess()` devuelve "lab" en ONDA Test (Laboratorio completo), "extras" en la oficial (`EXTRAS_CHANNELS = ["android"]`) y "none" en la web.
  - `GRADUATED_LAB_CARDS` lista lo que pasó a la oficial, y `useLabFeature(id)` dice si una función está en este canal.
  - En la oficial, la sección se llama «Extras» y muestra solo lo que pasó y no tiene otro sitio (`PLACED_LAB_CARDS`).
  - Siguen solo en ONDA Test: el visualizador, audífonos y carro, y el duelo del Jam.
- **Cada función en su sitio:**
  - La fusión, en la Biblioteca.
  - La playlist en común, en la conversación con cada amigo: botón de lista y `SharedPlaylistPanel`.
  - Las letras traducidas, en Configuración (`lyrics-below.ts`): la traducción va debajo de cada línea, en la vista previa y en la letra a pantalla completa.
  - El clip para estados, en el menú de la canción que suena (`StatusClipSheet`, se abre desde `LabRuntime`).
  - El modo coche, en el menú de la cuenta (menú del avatar y panel de ONDA Test).
- **Android:**
  - Los permisos de la alarma y de la ubicación, y `LabAlarmReceiver`, pasaron al manifiesto principal. La prueba `flags.test.ts` ahora exige la nueva regla.
- **Clip:**
  - **Causa del fallo:** `PluginCall.getLong()` de Capacitor solo acepta `Long`, y los números de JavaScript llegan como `Integer`. Por eso `startMs` siempre valía 0.
  - **Arreglo:** el lector nuevo `PluginArgs.toLong` acepta cualquier número. Se usa en `makeClip`, en `ackNotificationAction` y en `positionMs` de `setQueue`, aunque la interfaz hoy no manda este último.
- **Compartir letra:** `LyricShareSheet` permite elegir hasta 4 líneas y comparte la imagen o, en Android, un video con ese tramo (`clipSpanForLines`).
- **Máquina del tiempo:** ahora va de 1950 a hoy, con las décadas de los 50s, 60s y 2020s, y botones de −1 y +1 año.
- **Gestos** (`GestureRules`):
  - Agitar tres veces para volver a la canción anterior.
  - Pasar la mano dos veces sobre el sensor de proximidad para pausar o seguir. Si el sensor queda tapado más de 0,9 s, como en el bolsillo, no cuenta.

**Comprobado:**

- Pruebas Java locales: `PluginArgsTest` (2) y `GestureRulesTest` (2).
- `vitest` completo: 1427 pruebas. Lint y tipos en verde.
- En Chromium: el Laboratorio muestra las marcas «En la oficial» y el interruptor de Configuración guarda la preferencia.
- `LabMotion`, el plugin y `ClipMaker` solo se compilan en CI.

**Después:** el usuario pidió llevar también el duelo del Jam a la oficial.

- Se añadió `jam-duel` a `GRADUATED_LAB_CARDS`, y `Jam.tsx` usa ahora `useLabFeature("jam-duel")`.
- El servidor ya estaba en spotv3.

**Arreglo posterior (1.1.232, pedido del usuario):**

- **Fallo:** el botón «Español» de la letra no traducía en Android.
- **Causa:** `translateLyricsLines` llamaba a `/api/translate` en spotv3, y Google rechaza las IP de servidores.
- **Arreglo:** en Android usa ahora `requestLyricTranslation`, que traduce en el teléfono con las mismas líneas y la misma caché que la opción de Configuración. Si el teléfono no puede traducir, sigue probando con el servidor.

**Falta:** probar en el teléfono el clip, los gestos nuevos y la oficial con «Extras». La oficial se publica cuando el usuario lo confirme.

## 2026-12-24 · Jam: barra sobre el reproductor y modos de la cola

**Hecho:**

- **Barra del Jam:** en el teléfono tapaba el reproductor (captura del usuario), porque `bottom-20` no contaba el reproductor ni la navegación, que juntos miden 134 px.
  - Ahora queda a `8.75rem` más el área segura; en tablet, a `9.75rem`; en escritorio, como antes.
  - La letra y el chat del Jam subieron en la misma medida.
- **Modos de la cola** (`JamQueueMode` en `jam-store.ts`): el anfitrión elige entre «Solo pedidos» (como antes), «Todos añaden» y «Elección libre».
  - Los invitados usan `queueAdd` y `queueRemove`; el servidor guarda esos cambios en `queueOps`.
  - El anfitrión los recibe en su latido solo si lo pide (`takeOps`). El latido nativo de Android en segundo plano no los pide, para que no se pierdan.
  - `applyJamQueueOps` pone lo añadido a continuación, en orden, sin repetir, y nunca quita la canción que suena.
- **Puente** (`jam-queue-bridge.ts`): mientras eres invitado, «Añadir a la cola» y «Quitar» de los dos reproductores van al Jam. En «Solo pedidos», añadir manda una petición al anfitrión.

**Comprobado:**

- Pruebas del servidor (modos, permisos y entrega única) y de `applyJamQueueOps`. `vitest` completo: 1424 pruebas. Lint y tipos en verde.
- Medida en Chromium: el reproductor y la navegación ocupan 134,5 px en el teléfono y 150,5 px en tablet.
- En Chromium, con el servidor simulado: el anfitrión eligió «Elección libre» y la canción que añadió una invitada apareció en su cola.

**Falta:**

- ~~Subir a spotv3 el servidor de los modos.~~ Hecho con el permiso del usuario: spotv3 71068fd, Vercel en verde, 15 pruebas del Jam pasan allí.
- Probarlo en dos teléfonos.

## 2026-12-24 · Playlist fusión (Laboratorio)

**Hecho:**

- **Servidor (`social-store.ts`, `api/social`):** cada perfil del chat puede compartir una muestra de gustos (`tastePublish`: hasta 50 canciones y 20 artistas). La lee solo un amigo, con `fusion` (si no, 403), y `tasteClear` la borra. El cuerpo admite ahora 32 KB, para que quepan 50 canciones con portada.
- **`lab/fusion.ts`:** `buildFusion` pone primero las canciones que les gustan a los dos, luego las de artistas que escuchan ambos, y después se turnan. `tasteAffinity` da de 0 a 100: mitad por canciones y mitad por artistas.
- **Tarjeta «Playlist fusión»:**
  - El interruptor «Compartir mis gustos» es opcional: comparte el top de reproducciones y los me gusta recientes, y se renueva una vez al día.
  - Crea la fusión con el amigo elegido y añade hasta 12 canciones de los artistas en común.
  - Muestra la afinidad y de quién es cada canción, y permite guardarla en la biblioteca.

**Comprobado:**

- Pruebas de la mezcla y de la afinidad, y del servidor: solo un amigo ve la muestra, apagarla la borra y caben 50 canciones.
- `vitest` completo: 1419 pruebas. Lint y tipos en verde.
- En Chromium, con un amigo simulado, salió una afinidad del 42 % y el orden esperado.

**Después, el mismo día:** la fusión pasó a ser un tipo de playlist, a pedido del usuario.

- Se crea desde el botón «Fusión» de la Biblioteca (con el Laboratorio activo) o desde su tarjeta. Se pueden elegir hasta 10 amigos.
- `buildGroupFusion` ordena: primero lo que les gusta a más personas, luego los artistas que comparten al menos dos, y después se turnan.
- Queda guardada como playlist local con `autoRefresh.source = "fusion"` y la lista de amigos, y `refreshDuePlaylists` la vuelve a mezclar cada día (`generateFusionTracks`). Funciona con cualquier sesión, porque usa el chat y no Spotify.
- Los amigos que aún no comparten sus gustos quedan fuera, y un aviso lo dice.
- El servidor ya está en spotv3 (451aa4f, Vercel en verde).
- Comprobado: `vitest` completo, 1420 pruebas. En Chromium, la fusión de tres personas se guarda como «Fusión: tú, Mapu y Leo», con 60 canciones como límite y renovación diaria.

## 2026-12-24 · Letras traducidas más fiables

**Problema:** el usuario reportó que la traducción fallaba. Al revisar el código salieron cuatro causas posibles:

1. Toda la letra iba en una sola dirección GET de más de 10 000 caracteres, que el traductor rechaza.
2. Si el traductor juntaba dos líneas, el número de líneas no cuadraba y se descartaba todo.
3. Las letras de más de 4500 caracteres o 150 líneas se rechazaban.
4. El plan B (`/api/lab/translate`) no está en spotv3.

**Hecho:**

- `LyricsTranslation.java` (clase pura) parte la letra en trozos de unos 1800 caracteres. Primero usa el traductor por líneas (`clients5…/translate_a/t`, una consulta por línea), así cada traducción cae en su línea. Si ese falla, usa el de texto corrido y realinea con los saltos del original (`parseJoined`).
- `translateLyrics` en Android devuelve las líneas ya traducidas, sin tope de largo. Si Google pide captcha (302, 403 o 429), la pantalla dice «Google no deja traducir desde esta red ahora».
- En la web, `parseGoogleTranslation` también realinea en vez de exigir el mismo número de líneas.

**Comprobado:**

- `LyricsTranslationTest`: 4 pruebas en local con JUnit.
- `vitest` completo: 1415 pruebas. Lint y tipos en verde.

**Sin comprobar:** el traductor real, porque rechaza la IP de este contenedor. Tampoco se probó en el teléfono.

## 2026-12-24 · Biblioteca que no abría secciones y clip desde el principio

**Hecho:**

- **Biblioteca (teléfono):** desde la pestaña Biblioteca, las opciones del menú de la cuenta (Recientes, Estadísticas de reproducción, Tus avisos…) no se abrían. La biblioteca se pinta encima de la vista (`mobileLib`) y solo se cerraba al navegar desde dentro de ella. Ahora `navigate` la cierra siempre, venga de donde venga.
- **Clip para estados:** salía con el principio de la canción y no con el tramo elegido. Ahora `ClipMaker.cutToWav` decodifica la canción y guarda solo ese tramo en un WAV antes de montar el video. Primero intenta saltar cerca del inicio; si el archivo no lo permite, decodifica desde el principio y descarta lo anterior. Ya no depende del recorte del Transformer.

**Comprobado:** tipos, lint y `vitest` completo (1415 pruebas).

**Sin comprobar:** `cutToWav` en un teléfono; lo compila el CI.

## 2026-12-23 · Avisos de mensajes, precarga a 3 y cinco funciones del Laboratorio

**Hecho:**

- **Avisos de mensajes (Android, todas las versiones):** WorkManager revisa el buzón del chat cada 15 minutos (`ChatCheckWorker`) y, durante la media hora siguiente a salir de ONDA, cada 2 minutos. No usa FCM.
  - `ChatAlerts.pending` decide qué avisar: mensajes sin leer de amigos, posteriores a activar los avisos y no avisados antes. Con ONDA a la vista no avisa (`MainActivity.isVisible`).
  - Hay un aviso por amigo en el canal «Mensajes de amigos». Al tocarlo, `onda://chat/<id>` abre esa conversación.
  - Guarda solo la identidad del chat (aleatoria), nunca la sesión de Spotify.
  - Se activa solo con el perfil del chat (`syncChatAlerts`), que pide el permiso de notificaciones. Se apaga en Configuración › «Avisos de mensajes».
- **Precarga:** de 5 canciones a 3 (las 2 siguientes y la anterior: `UPCOMING_LINKS = 2`). Atiende P-11.
- **«Sin conexión»:** de 10 a 100 canciones. Con más de 50 lee 3 páginas de «Me gusta» y 12 éxitos por artista.
- **Laboratorio (solo ONDA Test):**
  - **Modo coche** (`LabCarMode`): pantalla completa con botones grandes, «me gusta» y voz («pon Karol G», limpiado por `carVoiceQuery`). La pantalla se mantiene encendida (Wake Lock).
  - **Letras traducidas:** cada línea con su traducción al español debajo, y la que suena resaltada. En Android traduce el propio teléfono (`translateLyrics`), porque el traductor rechaza IP de servidores. En la web se usa `/api/lab/translate`. Se guardan las últimas 60.
  - **Clip para estados** (`ClipMaker`, Media3 Transformer): video vertical MP4 de 15 o 30 s con la tarjeta de la canción, la letra de ese tramo y el audio real.
    - Solo con canciones descargadas o completas en la caché: no pide nada a YouTube.
    - Al terminar abre el menú de compartir.
  - **Duelo en el Jam:** el anfitrión enfrenta las dos siguientes de la cola, todos votan durante 45 s y la ganadora pasa a ser la siguiente. Las acciones son `duelStart`, `duelVote` y `duelFinish`; empatar favorece a la primera.
  - **Playlist en común:** una lista por pareja de amigos del chat (`sharedGet` y `sharedEdit`, hasta 100 canciones). Los dos añaden y quitan, y se refresca cada 30 s.
  - **Widget:** ya existía (dos tamaños, con anterior, reproducir, siguiente y me gusta), así que no se hizo nada.
- **Corrección:** el clima del Laboratorio tumbaba la pantalla entera si el servidor respondía algo incompleto. Ahora lo descarta.

**Comprobado:**

- Lint (0 errores), tipos y `vitest` completo: 256 archivos y 1415 pruebas.
- Pruebas nuevas:
  - `chat-alerts`;
  - `lab-translate` (formato del traductor, límites, origen);
  - `jam` (duelo);
  - `social` (playlist en común, incluido que alguien de fuera reciba 403).
- `ChatAlertsTest` (JUnit, 3 pruebas) pasó en local.
- En Chromium a 390 px se vieron las tarjetas, el modo coche y la playlist en común.

**Sin comprobar:**

- `ChatCheckWorker`, `ClipMaker` y los métodos nuevos del plugin: los compila el CI, porque Media3 Transformer no se puede descargar aquí.
- El traductor real: rechaza la IP de este contenedor.
- El duelo y la playlist en común necesitan la ruta nueva en spotv3. Hasta entonces muestran «aún no está en el servidor».
- Todo en un teléfono real.

**Publicado:** ONDA Test 1.1.222.

**spotv3 (24-dic, con permiso del usuario):** en `fc2ff54` se subieron el duelo (`jam-store.ts`, `api/jam`) y la playlist en común (`social-store.ts`, `api/social`), con sus pruebas: 23 en verde, y tipos sin errores. Vercel desplegó bien. No se subió `/api/lab/translate`, porque el APK traduce desde el teléfono.

## 2026-12-23 · «Sin conexión» a tu medida y revisión de pantallas estrechas (S25)

**Playlist «Sin conexión»** (pedido del usuario y de otras personas):

- En Configuración, el interruptor «Usar la playlist «Sin conexión»». Activado por defecto, como antes. Apagado, no se descarga nada nuevo y lo ya descargado se conserva.
- Con la playlist activada aparecen dos barras:
  - **Cantidad de canciones:** de 10 a 60, en pasos de 5. El tope cuida las peticiones a YouTube, porque cada canción es una descarga.
  - **Qué escuchar:** de 0 a 100 % de canciones nuevas, en pasos de 10. A la izquierda «Lo que te gusta», a la derecha «Nuevas».
- Al mover las barras aparece «Guardar y actualizar ahora». Guarda (`saveWeeklyOfflineSettings`) y la app vuelve a armar la playlist al momento (evento `onda:weekly-offline-settings` y `clearWeeklyOfflineRefresh`).
- **Lo que te gusta:** tus favoritas y tu top (`seedTracks`) más los 50 «Me gusta» más recientes (`me/tracks`, una petición a Spotify). Se barajan cada semana.
- **Lo nuevo:** recomendaciones (`fetchSmartRecommendations`) y éxitos de tus artistas, sin ninguna que ya esté entre lo que te gusta.
- `mixWeeklyOfflineTracks` reparte las canciones según la barra y las intercala en proporción. Si un lado no alcanza, completa con el otro.
- Cada canción lleva su insignia: «Te gusta» o «Nueva para ti».
- Antes hacían falta exactamente 30 canciones. Ahora basta con el 80 % de lo pedido (`weeklyOfflineMinimum`); con menos, se conserva la semana anterior.

**Samsung S25 «todo sobrepuesto»:** no se pudo reproducir sin el teléfono. Se revisó lo siguiente:

- **Márgenes de las barras del sistema:** Capacitor 8 (`SystemBars`, `insetsHandling: "css"`) cubre los dos casos. Con WebView 140 o superior, `env()` devuelve los márgenes reales; con uno anterior, encoge la vista entera para que no quede debajo de las barras.
- **Letra del sistema:** ya está limitada al 110 % (`MainActivity`).
- **Pruebas en Chromium:** 320, 360 y 384 px, con la letra agrandada al 110 %, en Inicio, Buscar, Novedades, DJ Livi, Biblioteca, Offline y Configuración. Se buscaron desbordes, textos cortados y elementos que se pisan.
- **Fallo encontrado en DJ Livi:** el campo para escribir quedaba en unos 70 px, porque el botón «Enviar» con texto ocupaba la fila. Por debajo de 420 px ahora solo se ve el icono (con `aria-label`) y el texto de ejemplo es más corto. El campo pasó a 144 px.
- Lo de Buscar (emojis sobre las tarjetas) es parte del diseño.
- **Falta:** una captura del S25 para dar con la pantalla exacta. Queda en D-12.

**Comprobado:** 6 pruebas nuevas de la mezcla, los límites, «apagada» y la descarga mezclada. En Chromium, las barras guardan la configuración. Lint, tipos y `vitest` completo en verde (1406 pruebas). **Sin comprobar:** la descarga real en un teléfono.

## 2026-12-23 · Arrastres más fluidos

El usuario notó trabada la animación de desplazamiento. Causas y cambios:

- **Arrastrar el reproductor** (`usePanelDragDismiss`): leía `panel.offsetHeight` en cada `touchmove`, lo que fuerza un recálculo de la página entera, y aplicaba un estilo por evento táctil (hay más eventos que cuadros de pantalla). Ahora mide la altura una vez por gesto, aplica un cambio por cuadro con `requestAnimationFrame` y marca el fondo con `will-change: opacity` solo mientras se arrastra.
- **Panel de la cuenta** (`AccountDrawer`): el arrastre era elástico (`dragElastic` 0,9), así que el panel se quedaba atrás del dedo. Ahora sigue al dedo 1:1 hacia la izquierda, vuelve a su sitio con `dragSnapToOrigin` y el fondo se aclara con el arrastre (`useMotionValue` / `useTransform`). Las animaciones de entrada y salida usan píxeles (−400) para que el valor del arrastre no mezcle unidades.
- **Barra superior al desplazarse** (`MusicApp`): en el teléfono aplicaba `backdrop-blur-xl` sobre un fondo opaco al 95 %. El desenfoque casi no se veía y se recalculaba en cada cuadro del desplazamiento. Ahora el desenfoque se aplica solo desde `md` (tableta y PC). Esto llega a todos los canales en pantallas estrechas y no cambia nada visible.

**Comprobado:** en Chromium, el dedo bajó 100 px y el panel se movió 100 px, con el fondo al 72 %; para probarlo se activó un momento el canal `web` en local. La prueba del arrastre del reproductor ahora avanza un cuadro antes de mirar la posición. Lint, tipos y `vitest` completo en verde (1400 pruebas). **Sin comprobar:** la fluidez en un teléfono real.

## 2026-12-23 · Menos retraso en el Jam

El usuario pidió mejorar el retraso del Jam. Las causas, leyendo el código:

- el invitado proyectaba la posición con su propio reloj y la hora del servidor (`beatAt`), y los relojes de los teléfonos difieren;
- la posición del anfitrión se medía al enviarla, pero el servidor la fechaba al recibirla (no se descontaba el viaje por la red);
- se toleraban 1,5 s de diferencia;
- la única corrección era un salto, con 4 a 6 s de espera entre saltos.

Cambios:

- **Reloj:** cada respuesta del Jam (`create`, `heartbeat`, `join`, `touch`) lleva `serverTime`. Cada teléfono estima su diferencia con el servidor con `createJamClock` (web) o `JamSync.Clock` (Java), usando la muestra con el viaje más corto de las últimas ocho.
- **Momento de la posición:** el anfitrión envía `positionAt`, la hora del servidor estimada cuando midió la posición, solo si ya conoce el reloj. El servidor lo acepta si cae entre 5 s antes y ahora (`cleanPositionAt`), y los invitados lo reciben en el estado.
- **Corrección sin saltos:** hasta 60 ms no se toca nada. Hasta 1 s, la canción se acelera o frena en proporción, como mucho un 4 % y sin cambiar el tono: `planJamCorrection` / `JamSync.plan`, `PlayerApi.setSyncRate` y `Onda.setJamTuning({ nudge })`. En Android se multiplica en `deckSpeed()`; en la web solo afecta al motor de audio directo, porque el de YouTube no admite velocidades finas. Más de 1 s sigue saltando, con la misma pausa entre saltos; entretanto se acerca al 4 %. La velocidad vuelve a 1 al pausar, al cambiar de canción y al salir del Jam.
- **Ajuste de retraso manual:** de −500 a +500 ms en la pantalla del invitado («Ajuste de retraso»), para auriculares Bluetooth. Se guarda en el teléfono y llega también al servicio nativo.
- Tras cargar una canción nueva, la posición se recalcula a los 700 ms; antes se usaba la de 700 ms atrás.
- «Sincronizado» ahora significa menos de 250 ms de diferencia.

**spotv3:** se desplegó solo el servidor del Jam (`jam-store.ts`, la ruta `api/jam` como parche sobre la versión de spotv3 y su prueba). Vercel lo desplegó correctamente. Es compatible en los dos sentidos: las apps antiguas ignoran los campos nuevos, y si una app nueva habla con un servidor sin `serverTime`, usa la hora local como antes.

**Comprobado:** pruebas nuevas de reloj, posición, ajuste manual y corrección (TS); `JamSyncTest` (Java, compilado y ejecutado aquí con JUnit); prueba de `cleanPositionAt`. Lint, tipos y `vitest` completo en verde (1400 pruebas). Se actualizaron tres pruebas que leen el código y esperaban el umbral de 1,5 s o `shouldHardSyncJamPosition` en `Jam.tsx`. El resto del servicio Java se compila en CI. **Sin comprobar:** cuánto mejora en dos teléfonos reales.

## 2026-12-23 · Cuatro fallos del panel de la cuenta y del chat (fotos del usuario)

- **El panel no se abría al bajar en una pestaña, ni en Biblioteca:** el panel vivía dentro de la barra superior. Al desplazarse (y siempre en Biblioteca, porque muestra título) la barra aplica `backdrop-blur`, que crea un bloque contenedor para lo `fixed`: el panel quedaba encerrado en la barra y solo se veía un recuadro negro. Ahora se pinta con `createPortal` en `<body>`.
- **Aviso de mensajes nuevos cuando el último era mío:** con `automaticDeserialization: false`, `@upstash/redis` devuelve HGETALL como lista plana `[campo, valor, …]`. El servidor leía las marcas de «leído» como vacías, contaba todo como no leído y nunca mostraba «Visto». Lo corrige `hashFromRedis` en `social-kv.ts`, también desplegado en spotv3 (solo ese archivo y su prueba: es el servidor del chat).
- **Ajustes del servidor cortados por arriba:** el contenedor centraba (`items-center`) una ventana más alta que la pantalla. Ahora la ventana empieza arriba, respeta la barra de estado y se desplaza.

**Comprobado:** prueba de `hashFromRedis`. En Chromium, con la página desplazada, el panel ocupa toda la pantalla (para probarlo se activó un momento el canal `web` en local y luego se quitó). Lint, tipos y `vitest` completo en verde (1392 pruebas). En spotv3: prueba del chat y despliegue de Vercel correctos.

## 2026-12-23 · Panel de la cuenta y arrastrar el reproductor (video «diseño»)

**Hecho:** adaptación del video `diseño.mp4` que el usuario dejó en su carpeta del PC.

- **Barra superior del teléfono:** tu foto pasa a la izquierda y abre `AccountDrawer`, un panel lateral como el de Spotify. Contiene tu perfil musical; Estadísticas, Recientes, Tus avisos y Configuración; Jam, Modo fiesta, Mis dedicatorias y Laboratorio; una fila de amigos con «Invitar a amigos»; «Mensajes» con las últimas conversaciones y «Nuevo mensaje»; tutorial, ajustes del servidor, cambiar de cuenta y cerrar sesión. Se cierra tocando fuera, deslizando a la izquierda o con Atrás. Un punto verde en tu foto avisa de mensajes sin leer.
- Arriba solo quedan los avisos: la actualización disponible y el Jam en vivo (`JamManager` recibe `idleButtonClassName`). Desde `md` hacia arriba (tableta y PC) la barra no cambia.
- `openChat(friendId)` abre el chat directamente en la conversación con ese amigo.
- **Gesto del reproductor:** `usePanelDragDismiss` permite arrastrar el reproductor abierto hacia abajo desde cualquier punto mientras la lista está arriba del todo. El panel sigue al dedo, el fondo se aclara, y al soltar se cierra (más de un 22 % de la altura, como mucho 160 px, o un gesto rápido) o vuelve a su sitio. No interviene en la barra de tiempo, los deslizadores ni los gestos laterales de la portada (cambiar de canción). Antes solo se cerraba deslizando la portada, de golpe. Ahora además entra deslizándose desde abajo.

**Comprobado:** `src/hooks/usePanelDragDismiss.test.tsx` (seguir al dedo, cerrar, volver, no robar el gesto con la lista desplazada, en la barra de tiempo, hacia arriba o de lado). Lint sin errores, tipos limpios y `vitest` completo en verde (1390 pruebas). En Chromium, con la interfaz del APK y respuestas simuladas: barra con la foto, el panel con amigos y mensajes, cerrarlo deslizando, y abrir el chat de un amigo desde el panel.

**Sin comprobar:** el arrastre del reproductor en un teléfono real (en el navegador no había canción sonando para abrirlo). La web (spotv3) no se tocó.

**Canales (decisión del usuario, 23-dic):** solo ONDA Test; si sale bien, también la app oficial; nunca la web. El panel y el arrastre se activan con `ACCOUNT_DRAWER_CHANNELS` (`AccountDrawer.tsx`) y `PLAYER_DRAG_CHANNELS` (`usePanelDragDismiss.ts`), las dos en `["android-test"]`. En la app oficial y en la web se ve la barra de siempre y la portada sigue cerrando el reproductor al deslizarla, aunque spotv3 incorpore `main`. Una prueba impide que esas listas incluyan `"web"`. Para la app oficial, añadir `"android"` a las dos.

## 2026-12-23 · Chat entre amigos

**Hecho:** chat dentro de ONDA, con un botón de burbuja en la barra superior que muestra cuántos mensajes y solicitudes están sin leer.

- Perfil del chat: solo pide un nombre. El teléfono guarda una clave aleatoria y el servidor solo su huella SHA-256. No usa la sesión de Spotify.
- Amigos: cada perfil tiene un código de 8 caracteres (`K7Q2-M9XA`). Se agrega a alguien escribiendo su código o con un enlace `https://spotv3.vercel.app/?amigo=CÓDIGO`, que abre la app en Android (`friendCodeFromAndroidUrl` en `mobile/main.tsx`). El otro acepta o rechaza. Si los dos se agregan, quedan como amigos directamente. Se puede eliminar a un amigo y cancelar una solicitud.
- Conversación: texto, la canción que suena (con «Escuchar» y «A la cola») y la invitación al Jam (con «Unirme al Jam», que usa `onda:join-jam`). Muestra «Visto». Se consulta cada 3 s con la conversación abierta y cada 20 s la lista, solo con la app a la vista.
- Para enviar a un amigo: «Enviar a un amigo» en el menú de cada canción y «Enviar a un amigo por el chat» en la hoja del Jam (`shareToFriend`).
- Servidor: `POST /api/social` con `action`, control de origen y límites (240/min en general, 6 registros/h, 30 solicitudes/h, 40 mensajes/min). Los datos se guardan en el mismo Redis (Upstash) que el Jam (`social-kv.ts`): 300 mensajes por conversación, que caducan a los 120 días sin actividad.

**Comprobado:** `tests/social.test.ts` recorre todo el flujo por la ruta (agregar, aceptar, conversar, Jam, canción, leídos, eliminar, claves falsas, origen y límite). Lint sin errores, tipos limpios y `vitest` completo en verde (1386 pruebas). En Chromium, dos navegadores separados se agregaron y conversaron con la API local.

**Desplegado:** con el visto bueno del usuario, la ruta y sus tres archivos se copiaron a spotv3 (`master`, commit «Servidor del chat entre amigos»). Allí pasaron las 1206 pruebas, `next build` y el despliegue de Vercel.

**Web (PC):** con el visto bueno del usuario, la interfaz del chat también pasó a spotv3 (commit «Chat con amigos en la web»): `Chat.tsx`, `social-client.ts` y los cambios del chat en `Jam.tsx`, `MusicApp.tsx` y `TrackSheet.tsx`, sin traer otros cambios de `main`. Pasaron las 1206 pruebas, `next build` y el despliegue de Vercel.

**Sin comprobar:** el chat contra el servidor real (el proxy de esta sesión bloquea spotv3.vercel.app) y en un teléfono. No hay notificaciones push: los mensajes se ven al abrir la app.

## 2026-12-22 · Edición de audio: revisión, fallos corregidos y efectos nuevos

**Fallos encontrados y corregidos:**

- El «Refuerzo de volumen +3 dB» no hacía nada en Android: `OndaPlugin.setEqualizer` no pasaba `normalize` al servicio.
- En Android, el panel decía «En espera · modo clásico» aunque el ecualizador sonaba: solo reconocía el motor `html`, no `native`. El panel usa ahora `usePlayerControls()`.
- Al volver a activar un efecto creativo se oían restos del anterior: el estado de los filtros no se vaciaba al cambiar de tipo. Ahora se vacía (`clearState`).
- Elegir un perfil rápido no tocaba el Carácter del sonido: «Natural» no dejaba el sonido realmente plano. Ahora cada perfil fija también el Carácter y el recorrido del 8D.

**Nuevo:**

- Ecualizador: 7 estilos más (Electrónica, Hip hop, Reggaetón, Acústico, Clásica, Jazz, Audífonos pequeños). «Mis ajustes» guarda hasta 6 ajustes propios (`saveCustomEQ`). Una curva dibuja la respuesta real (`eqResponseDb`, con los mismos biquads RBJ).
- Carácter del sonido: **Brillo** (estante a 8 kHz, 0..6 dB) y **Quitar voz** (karaoke: baja el centro por encima de 150 Hz y conserva el bajo y los lados), en Java (`ToneShapingAudioProcessor`) y en WebAudio. Estilos nuevos: Brillante y Karaoke.
- Reverb: Cueva y Espacio infinito (`ReverbAudioProcessor.CAVE/SPACE`, `MAX_TYPE`).
- Efectos creativos: Lo-fi, Eco, Coro y Trémolo (`CreativeFxAudioProcessor`). Las líneas de retardo se reservan en `onConfigure`.
- 8D: recorrido «Péndulo», de oído a oído por delante (`Spatial8dAudioProcessor.setMode`), y estilos Hipnótico y Vertiginoso.
- Perfiles rápidos nuevos: Karaoke, Lo-fi para estudiar, Nightcore, Sueño, Estadio, Cueva y Péndulo 8D.
- «Restablecer todo»: dice qué efectos están activos y vuelve al sonido original con un toque.

**Comprobado:** lint sin errores, tipos limpios y `vitest` completo en verde. Pruebas nuevas en `tests/audio-editing-v2.test.ts` y pruebas Java nuevas para el eco, el cambio de efecto, el trémolo, el lo-fi, el coro, quitar voz, brillo y las salas nuevas. El panel se vio en Chromium: curva, guardar y volver a un ajuste propio, y las tarjetas de Reverb, efectos y 8D.

**Sin comprobar:** las pruebas Java solo corren en CI (aquí no hay SDK de Android). Cómo suena en un teléfono, sobre todo Quitar voz, depende de cada canción.

## 2026-12-22 · «Ayúdame a crear una cola de canciones de Martin Garrix» armaba una radio ajena

**Hallazgo (captura del usuario):** con el artista fuera del diccionario, la frase se interpretaba como la canción «martin garrix». El servidor armaba entonces una radio alrededor del primer tema que contenía el nombre: DJ Tao, Mikecrack, El Gran Martín Elías… El filtro del teléfono no actuaba porque la intención era `song`.

**Hecho:**

- `normalizeDjPhrasing` (`dj-nlu.ts`) lleva las formas largas a la que el DJ entiende: quita «ayúdame a / puedes / quiero que», convierte «crear una cola/sesión de» en «pon» y pasa la duración final («… de/por/para 2 horas») al principio. No toca las peticiones de listas.
- «canciones/música/temas de X» es siempre un artista, aunque no esté en el diccionario.
- En el servidor, una «canción» que coincide exactamente con el nombre de un artista se trata como ese artista.

**Comprobado:** pruebas nuevas en `dj-nlu.test.ts` y `route.test.ts` (la del servidor usa el caso de la captura). En onda-music, `vitest` completo en verde (251 archivos, 1372 pruebas), además de tipos y lint. En spotv3 (`b9010f9`) pasaron tipos, lint, `vitest` (1199 pruebas) y `next build`.

**Sin comprobar:** no se probó en vivo; el proxy bloquea `spotv3.vercel.app`.

## 2026-12-22 · «2 horas de Martin Garrix» traía a Maluma: el servidor del teléfono es spotv3

**Hallazgo:** el APK pide el DJ a `spotv3.vercel.app` (`DEFAULT_BACKEND_URL`), y spotv3 (master `d563556`) tiene la ruta `/api/dj` antigua: filtra por nombre contenido (`includes`) y mete los recopilatorios enteros. Las correcciones del servidor en `src/app/api/dj/route.ts` (filtro por id, `pickArtistMatch`, bandas sonoras, género con idioma) no llegan al teléfono hasta que spotv3 incorpore `main`.

**Hecho:** el teléfono filtra lo que devuelve el servidor cuando la petición es solo de artistas (`requestedOnlyArtists` y `keepRequestedArtists` en `dj-artist-match.ts`, usados en `DjLivi.tsx`). Si quita canciones, Livi dice cuántas.

**Comprobado:** prueba nueva con el caso real (Maluma, Martina La Peligrosa, Mikecrack y El Gran Martín quedan fuera). Lint sin errores, tipos limpios y `vitest` completo en verde (251 archivos, 1369 pruebas).

**spotv3 (con permiso del usuario):** se copiaron a spotv3 solo los archivos del DJ: la ruta `/api/dj` y sus pruebas, `dj-nlu`, `dj-artist-match`, `dj-live`, `DjLivi`, `DjEndlessRadio` y sus pruebas. Quedó en el commit `c61b92f` de master. En spotv3 pasaron tipos, lint, `vitest` (220 archivos, 1196 pruebas) y `next build`, y Vercel lo desplegó. No se pudo probar en vivo desde aquí porque el proxy bloquea `spotv3.vercel.app`. El resto de `main` (por ejemplo, el cambio de caché de tokens en `spotui-engine.ts`) sigue sin pasar a spotv3.

## 2026-12-22 · El DJ entiende mejor lo que se le pide

**Hecho:**

- Se probaron unas 35 frases reales contra el intérprete (`parseDjRequest`). Fallaban, entre otras: «sin reggaetón» (ponía reggaetón), «quita las canciones de Bad Bunny», «¿qué está sonando?» (por los signos), «otra más movida», «rock en español» y «cumbia para cocinar» (se perdía el género), «las mejores de Soda Stereo», «música cristiana», «temazos», «lo que escuché ayer» y «música de la película Encanto».
- Intenciones nuevas en `dj-nlu.ts`: `exclude` (`detectExclusion`), `refine` (`detectRefine`), `history` (`detectHistory`) y `soundtrack` (`detectSoundtrack`). El género admite `lang`, y un género con actividad se vuelve `hybrid`.
- En el teléfono (`DjLivi.tsx`): excluir un artista quita sus canciones pendientes de la cola, salta la que suena si es suya y lo filtra en lo que se pida después en la sesión (`sessionStorage`). Excluir un género pregunta qué poner en su lugar. «Algo más movido» ajusta la última selección, como los botones de ajuste. «Lo que escuché ayer» reproduce el historial de ese día. «… a la cola» suma la selección después de lo que suena.
- Las respuestas de Livi muestran como botones las sugerencias que ya mandaba el servidor.
- El servidor busca bandas sonoras, el género en el idioma pedido y, sin sesión que ajustar, convierte «más movido/tranquilo/viejo» en el ánimo correspondiente (`refineWithoutSession`).
- La pantalla del DJ pasó de `usePlayer()` a `usePlayerControls()`: ya no se vuelve a dibujar cada segundo.

**Comprobado:** las 35 frases dan la intención esperada. Pruebas nuevas en `dj-nlu.test.ts` y `DjLiviExclude.test.ts`. Lint sin errores, tipos limpios y `vitest` completo en verde (251 archivos).

**Sin comprobar:** los botones de sugerencia y la exclusión no se vieron en el navegador ni en un teléfono; se publican en ONDA Test para probarlos.

## 2026-12-22 · Ruleta de géneros que se quedaba en 9 y DJ que mezclaba artistas

**Ruleta (reporte del usuario):** el turno se quedó en la canción 9, volvió a la 1 y «Saltar» no llevaba a la 10.
- **Causa:** el turno contaba las canciones que la pantalla vio pasar. Con la app en segundo plano, o si la 10 fallaba y el motor la saltaba solo, una no se contaba. Con «repetir lista» activado, el motor volvía a la 1 y el turno no terminaba nunca.
- **Arreglo:**
  - La cola `lab:genre` ignora repetir y aleatorio en los dos reproductores (`QueueModes.fixedOrderContext` y `applyQueueModes` en Java, `isFixedOrderContext` en `player.tsx`), sin cambiar la preferencia del usuario.
  - El turno cuenta por la posición del reproductor en la cola (`turnProgress`).
  - Termina cuando la última llegó al final (`turnFinished`), o si la cola vuelve atrás.
  - Saltar en la última termina el turno. Una canción que se queda cargando 25 s se pasa sola.

**DJ (reporte del usuario):** «2 horas de un artista» trajo canciones de otros.
- **Causas:**
  1. Al recorrer la discografía entraban enteros los recopilatorios donde aparece el artista.
  2. El filtro por nombre era laxo: bastaba con que un nombre contuviera al otro.
  3. «solo Feid durante 2 horas» buscaba el artista «Feid durante», y «Peso Pluma por 2 horas» buscaba «Peso Pluma por».
  4. Se usaba el primer artista que devolvía Spotify.
  5. La radio infinita del DJ añadía canciones «parecidas» de otros artistas.
- **Arreglo:**
  - Nuevo `src/lib/dj-artist-match.ts`: `pickArtistMatch` elige el artista por nombre y `trackCreditsArtist` filtra por id o por nombre completo.
  - Las canciones de los álbumes se filtran por artista.
  - El parser quita conectores y coletillas («durante», «por», «sin repetir», «por favor»).
  - `detectArtistWithVibe`: «Bad Bunny para el gym» y «algo como Feid pero más tranquilo» ahora son artista + ánimo, antes perdían al artista.
  - `dominantSessionArtists`: la radio infinita sigue con el mismo artista si la sesión es de un artista, y ya no repite otra versión de una canción.
  - Las sesiones largas dicen qué entendió el DJ («solo canciones de X y colaboraciones») y, si no encontró el nombre exacto, qué artista usó.

**Comprobado:**
- Pruebas nuevas: `dj-artist-match.test.ts`, peticiones en `dj-nlu.test.ts`, recopilatorios en `route.test.ts`, radio en `dj-endless.test.ts`, `turnProgress` y `FixedOrderContextTest.java`.
- En el navegador, simulando el segundo plano, la ruleta pasó de la 9 a la 10, terminó el turno al saltar en la última y el turno 2 terminó solo.
- lint 0 errores, tipos sin errores y 1360 pruebas sin fallos. Java se prueba en CI.

**Nota de CI:** la primera prueba Java fallaba porque cargar `OndaPlaybackService` en una prueba unitaria inicia partes de Android. La regla pasó a `QueueModes.java`.

**Sin comprobar:** en el teléfono.

## 2026-12-22 · Laboratorio: Ruleta de géneros

**Hecho:** el usuario la pidió.
- **La ruleta:** una rueda a pantalla completa con 12 géneros. Al girarla elige uno al azar (no repite el anterior) y arma 10 canciones de ese género, sin repetir las de turnos anteriores. Se buscan en Spotify con `genre:` y palabras clave.
- **Turnos:** una vez que se gira, no se puede salir hasta que termine el turno. No hay botón de cerrar y el botón Atrás de Android solo muestra un aviso. Desde el segundo giro aparece «Retirarme», que devuelve lo que sonaba antes (`snapshotSession`/`restoreSession`).
- **Saltos:** 3 por turno. Una canción que no suena se pasa sola, sin gastar saltos.
- **Fin del turno:** cuando ya sonaron todas y la última llegó al final (`turnFinished`). Pausar a mitad de canción no lo termina.
- **Cola:** la nueva `lab:genre` es una cola finita en los dos reproductores (`getQueueEndPolicy` y `maybeRadio` en Java), así que no sigue con radio. Si la repetición de una canción está activa, se desactiva al empezar el turno.
- **Récord:** se guarda el récord de turnos.
- **Archivos:** lógica en `src/lib/lab/genre-roulette.ts`; pantalla en `src/components/lab/LabGenreRoulette.tsx`, montada en `LabRuntime`; tarjeta `GenreRouletteCard`.

**Comprobado:** `genre-roulette.test.ts` con 5 pruebas: la rueda se detiene en el gajo elegido, no repite género, arma 10 canciones sin repetir, retirarse solo desde el segundo giro, y pausar no termina el turno. En el navegador (Pixel 7, con Spotify simulado):
- girar se detuvo en Rock;
- durante el turno no había botón de cerrar;
- al terminar aparecieron «Girar otra vez» y «Retirarme»;
- retirarse cerró la pantalla.

lint 0 errores, tipos sin errores y 1349 pruebas sin fallos. El cambio en Java se prueba en CI.

**Sin comprobar:** en el teléfono, con canciones reales.

## 2026-12-22 · Web: la Wrapped Party abre la app

**Hecho:** con el permiso del usuario se tocó la web (spotv3), solo para la fiesta. En `master` entraron `PartyAppJump.tsx`, `buildPartyAppIntentUri` en `jam-app-open.ts`, `/party/[code]/page.tsx` y `public/.well-known/assetlinks.json` con `app.onda.music.test`. También la prueba `tests/party-app-jump.test.ts`. El commit no lleva `[apk]`, así que no sale ninguna versión para los teléfonos.

**Comprobado:** en spotv3, lint sin errores, tipos sin errores y 1177 pruebas sin fallos. Vercel desplegó el cambio: el `assetlinks.json` en producción lista los dos paquetes.

**Sin comprobar:** en el teléfono. Android vuelve a verificar los enlaces al reinstalar o actualizar la app; si sigue en el navegador, hay que añadir el vínculo a mano en los ajustes de la app.

## 2026-12-22 · Laboratorio: revisión y cuatro funciones nuevas

**Hecho:** el usuario pidió revisar, mejorar y ampliar el Laboratorio.

- **Revisión de las 16 funciones:**
  - Todas las tarjetas usaban `usePlayer()`, así que la pantalla entera se volvía a dibujar cada segundo. Ahora usan `usePlayerControls()`, como pide CLAUDE.md. `snapshotSession` y `restoreSession` aceptan `PlayerControlsApi`.
  - La Trivia leía solo las escuchas recientes; ahora usa el historial completo de estadísticas, igual que las demás.
  - El Clima no tenía forma de reintentar si fallaba; ahora tiene «Reintentar».
  - El resto se revisó sin encontrar fallos. «Lista a la medida» ya termina bien porque `lab:fit` es `finite-list`.
- **Nuevas** (etiqueta «Nuevo»), con la lógica en `src/lib/lab`:
  - **Tus números** (`pulse.ts`): racha de días (no se rompe por la mañana si ayer hubo música), récord, minutos de hoy, 7 días frente a la semana anterior, la canción más repetida hoy y los artistas descubiertos en 30 días. Esto último solo aparece si el historial tiene más de 45 días.
  - **Ruleta musical** (`roulette.ts`): elige una de tus canciones con peso 1/√veces, para que salgan las menos escuchadas, y no repite la anterior. Después suenan más del mismo artista y otras tuyas.
  - **Dales otra oportunidad** (`second-chance.ts`): artistas que sonaron 1 o 2 veces y hace más de una semana, uno por canción.
  - **Cápsula del tiempo** (`capsule.ts`): una canción y un mensaje sellados de 1 semana a 1 año, guardados en el dispositivo (solo los datos de la canción). `LabRuntime` avisa una vez por sesión cuando alguna está lista.

**Comprobado:** `src/lib/lab/new-lab.test.ts` (7 pruebas). Captura en el navegador (Pixel 7) con historial de prueba: números, ruleta girando y cápsula. lint 0 errores, tipos sin errores y 1344 pruebas sin fallos.

**Sin comprobar:** en el teléfono con el historial real.

## 2026-12-22 · La Wrapped Party no abría la app

**Hecho:** el usuario avisó que el enlace de la Wrapped Party abría el navegador aunque tuviera ONDA instalada. Causas:
- El APK solo declaraba como App Links `/` y `/buzon/`; `/party/CODIGO` no estaba.
- La página de la fiesta no tenía el salto con `intent://` que ya usan el Jam y el Buzón.
- `assetlinks.json` solo lista `app.onda.music`, así que en ONDA Test Android nunca verifica los enlaces.

Cambios:
- **Manifest:** `/party/` en spotv3.vercel.app y `onda://party`.
- **Enlace:** `partyCodeFromAndroidUrl` (public-web) lee el código del enlace.
- **App:** `mobile/main.tsx` lanza `onda:open-party`. `MusicApp` abre `WrappedPartyPlay` a pantalla completa; Atrás y la X lo cierran, y «Haz tu propio Wrapped» también lo cierra.
- **Web:** `PartyAppJump` en la página `/party/[code]` salta a la app con `buildPartyAppIntentUri`. Esa URI no fija el paquete, así que la abre ONDA u ONDA Test; si están las dos, Android pregunta.
- **assetlinks:** se añadió `app.onda.music.test` con la misma huella. El build `side` usa la firma debug, igual que la oficial.

**Comprobado:** `tests/party-links.test.ts` (enlaces, dominios rechazados, intent sin paquete, manifest, assetlinks). lint 0 errores, tipos sin errores y 1337 pruebas sin fallos.

**Pendiente:** el salto desde el navegador y el `assetlinks.json` nuevo viven en la web (spotv3). No funcionan hasta que la web incorpore `main`, y por la regla del usuario no se toca. Con la app ya actualizada, el enlace se abre en ONDA si Android tiene activado «Abrir enlaces compatibles» para ONDA (Ajustes › Apps › ONDA › Abrir de forma predeterminada).

## 2026-12-22 · «Abriendo instalador…» se quedaba para siempre

**Hecho:** el usuario avisó que al instalar una actualización ONDA decía «Abriendo instalador…» y nunca se abría nada.

El instalador usa una sesión de PackageInstaller. Android responde a `UpdateInstallReceiver`, y ese receptor:
- abría la confirmación del sistema desde su propio contexto, algo que Android 10+ puede bloquear para aplicaciones en segundo plano;
- si la instalación fallaba (firma distinta, sin espacio…), solo lo anotaba en el registro.

En los dos casos la interfaz no se enteraba y se quedaba esperando.

- El receptor ahora abre la confirmación desde la actividad de ONDA, que está visible. Solo si no hay actividad lo intenta como antes.
- El receptor avisa del resultado a la interfaz con el evento `updateInstallStatus`.
- `installUpdate` acepta `classic: true` para saltarse la sesión y abrir el instalador clásico (`ACTION_VIEW`).
- `MobileUpdatePrompt` muestra el motivo en palabras simples (`installErrorMessage`) y el botón «Abrir con el instalador del sistema».
- Si en 9 s no aparece nada y ONDA sigue a la vista, deja de decir «Abriendo instalador…» y ofrece esa misma vía.

**Comprobado:** `MobileUpdatePrompt.install.test.tsx`. Con una respuesta de Android `conflict`, el aviso deja «Abriendo instalador…», explica el motivo y el botón llama a `installUpdate` con `classic: true`. lint 0 errores, tipos sin errores y 1332 pruebas sin fallos. El Java solo se compila en CI.

**Sin comprobar:** en el teléfono. La versión instalada todavía tiene el instalador antiguo, así que esta actualización hay que instalarla a mano desde la release de GitHub.

## 2026-12-22 · Imágenes para compartir y portadas en alta resolución

**Hecho:** el usuario pidió mejorar las imágenes que se comparten (letra, Wrapped), arreglar «Descargar portada» y «Compartir tarjeta», y preguntó por qué las portadas se ven en baja resolución.

- **Portadas borrosas:** las canciones traían la portada de 300 px de Spotify, y las playlists y álbumes de las listas la de 60-64 px. En un móvil (2,5-3 píxeles por punto) eso se ve borroso en cuanto la portada pasa de ~120 puntos. `src/lib/cover-url.ts` (`coverUrl`) pide la misma imagen a otro tamaño cambiando la URL. Funciona con álbumes y artistas de Spotify, mosaicos, Google/YouTube Music y miniaturas de YouTube. `Cover` pide 300 px como mínimo y 640 px en las portadas grandes: reproductor, cabeceras, Explorar, Mix en directo, juegos y detalles de playlist.
- **Botones que no funcionaban en el APK:**
  - «Compartir o descargar PNG» de la tarjeta y «Crear portada PNG» del Playlist doctor usaban Web Share o un enlace `download` con blob, y el WebView de Android ignora los dos.
  - Ahora `sharePngImage` usa en Android el selector nativo (`Onda.shareImage`).
  - El nuevo `savePngImage` guarda en la galería (Imágenes › ONDA) con el nuevo `Onda.saveImage` (MediaStore, sin permisos). En Android 9 o anterior abre el menú de compartir.
  - La prueba `tests/share-cards.test.ts` impide volver a usar `download` fuera de `share-image.ts`.
- **Diseño:** las tarjetas de canción y letra y la lámina del Wrapped pasan a formato historia (1080×1920).
  - Fondo con la portada difuminada y su color protagonista (`vividColor`), en lugar del promedio, que quedaba marrón.
  - Portada a 640 px, fuente de la app y marca ONDA.
  - La letra va en un bloque del color de la portada, con aire entre versos.
  - El Wrapped muestra la imagen del artista, la canción o el disco de cada lámina, sus datos y una tira con las cinco canciones más escuchadas.
  - La portada del Playlist doctor pasa a 1200 px.
- La hoja de una canción tiene «Guardar portada» (640 px). La ventana de la tarjeta tiene «Compartir» y «Guardar imagen».

**Comprobado:** capturas de las tarjetas de canción, con frase y de letra, y de dos láminas del Wrapped, en el navegador con portadas de prueba. Con curl desde el PC del usuario: i.scdn.co, mosaic.scdn.co, i.ytimg.com y googleusercontent responden `Access-Control-Allow-Origin: *`, así que el canvas se puede exportar. Pruebas nuevas de `coverUrl`, color, compartir y guardar en Android. lint 0 errores, tipos sin errores y 1331 pruebas sin fallos. `saveImage` (Java) solo se compila en CI.

**Sin comprobar:** guardar y compartir en un teléfono real.

## 2026-12-21 · Botón de actualización en la barra superior

**Hecho:** el usuario pidió un botón en la barra superior que aparezca solo cuando haya una versión nueva, para revisarla e instalarla a mano si no se hizo antes.

- `src/lib/update-store.ts` guarda la versión disponible y comparte con el resto de la app si ya está descargada.
- `MobileUpdatePrompt` la publica aunque se cierre con «Más tarde» y registra cómo volver a abrirse.
- `UpdateAvailableButton` va en `topTools` de `MusicApp`, en la barra móvil y en la de escritorio. En la web nunca aparece, porque el aviso solo existe en Android. Si la descarga terminó, lleva directo a «Instalar actualización».
- Llega a ONDA Test ahora y a la app oficial cuando se publique allí. No se limitó con `<OnlyOn>` porque es una herramienta de actualización, no una función en prueba.

**Comprobado:** `UpdateAvailableButton.test.tsx` con el feed simulado. Sin versión nueva no hay botón. Con una versión nueva aparecen el aviso y el botón, el botón sigue tras «Más tarde» y vuelve a abrir el aviso. Captura de la barra en el navegador (Pixel 7). lint 0 errores, tipos sin errores y 1322 pruebas sin fallos.

La primera publicación falló en el CI de `main` (la de la rama había pasado). La prueba esperaba la consulta del feed con unos pocos ciclos fijos, y la consulta arranca en un temporizador. Ahora espera a que aparezca el aviso, hasta 3 s.

**Sin comprobar:** en un teléfono, con el feed real.

## 2026-12-21 · Los botones de velocidad solo subían la velocidad

**Hecho:** el usuario avisó que en la hoja de velocidad cualquier botón, y hasta la barra, subía la velocidad. Los botones − y + usaban la utilidad `tap` sin `relative`, y en pantallas táctiles su zona ampliada (`::after` absoluto) cubría la hoja entera: ganaba siempre «Más rápida». Pasaba en la hoja del editor (desde 1.1.177) y en «Cambiar velocidad de la canción». Se añadió `relative` y la prueba `tests/tap-zone.test.ts`, que exige posición en todo botón con `tap`.

**Comprobado:** con un Pixel 7 emulado con toques, «Más lenta», los botones de % y la barra funcionan en las dos hojas. La prueba nueva falla sin el arreglo y pasa con él. lint 0 errores, tipos sin errores y 1320 pruebas sin fallos.

**Sin comprobar:** en un teléfono real.

## 2026-12-21 · Mix: lo que faltaba frente a los videos

El usuario probó la primera versión y pidió lo que faltaba de los videos: la línea verde, las ondas a color y el resto. Todo va solo en ONDA Test.

**Hecho (solo ONDA Test):**

- **Editor nuevo propio** (`src/components/mix/MixEditor.tsx`). `TransitionEditor` lo abre en ONDA Test y en los demás canales deja el clásico, con sus opciones de siempre. Lo compartido pasó a `src/components/mix/shared.tsx`.
  - Línea verde que recorre las dos ondas durante la vista previa y sigue por B. Usa `usePlayerClock`.
  - Ondas a color: A blanca y naranja, B naranja y azul.
  - Capas en color: volumen azul, ecualizador amarillo, filtro rosa y efectos morado. Con una hoja abierta solo se ve su capa y el escenario sube.
  - Hojas que se pasan de lado con puntos: Volumen, Ecualizador, Filtro, Efectos y Bucles. No tapan el escenario, y lo elegido se oye al momento gracias al método nativo nuevo `updateMixPreview`.
  - «Personalizar» (Volumen, Ecualizador y Filtro): se dibuja sobre la onda con puntos libres. Arrastrar mueve un punto, tocar añade uno y tocar dos veces lo quita.
  - Al arrastrar una onda aparecen el minimapa de la canción entera, la rejilla de pulsos (blanco el pulso, verde el inicio de compás) y las flechas ‹ › para mover un compás.
  - Filas en lista con barra de color, valor y ›, en un panel plegable con «^».
  - Duración como selector 2/4/8/16 con «Elige cuánto dura la transición».
  - Menú ⋮ con «Restablecer» y «Rueda Camelot».
- **Transiciones nuevas** (`transitions.ts` y su réplica en `TransitionProgram.java`):
  - Presets: Crecer, Disolución, Impulso, Eco cálido, Fusión, Onda grave, Fundido gradual y Sin transición.
  - Volúmenes: corte con fade in de 1 compás, corte con superposición de 1 compás y fade in con salida rápida.
  - Efectos: eco de ¾ y de ½ (salida y corte) y salida con reverberación. La reverberación es nueva en `TransitionFxAudioProcessor`: combs y allpass, con 3 s de cola.
  - Capas dibujadas en `lanes`, de 2 a 24 puntos [p, valor].
- **Velocidad de la canción entera** en el Mix: menú ⋮ de cada canción → «Cambiar velocidad de la canción».
  - La hoja tiene BPM grande, %, regla, botones, la canción anterior como referencia y Escuchar.
  - Se guarda en `PlaylistMix.speeds`.
  - El servicio aplica `songSpeedFor` a la canción que suena (`currentSongSpeed`, por la velocidad global). El beatmatching iguala el tempo que suena de A (`speedWithSongs`), y B se queda a su velocidad al terminar.
  - La lista marca el BPM ajustado en verde.
- **Lista del Mix:**
  - Píldoras «Auto ›» y «Personalizada ›» con icono.
  - Aviso «Mix activado».
  - ⓘ con la rueda Camelot.
  - «Canciones recomendadas según esta playlist» con BPM y clave (solo de la caché) y +. Las recomendaciones salen del servidor, no de YouTube.
- **Reproductor:** «Transición en directo» grande. Las dos portadas van juntas en un marco amarillo, y la que entra llega deslizándose.

**Comprobado:**

- lint 0 errores (6 avisos de siempre), tipos sin errores y `npm test` 1319 pruebas sin fallos.
- `TransitionEditor.v2.test.tsx` cubre hojas deslizables, ✓, Personalizar, duración, menú, hoja de velocidad, `setSongSpeed` y `speedWithSongs`. La tabla de paridad se amplió con los modos nuevos, las capas dibujadas, los efectos, `echoBeats`, `reverbSendA` y `speedWithSongs`.
- Java en local con sustitutos de Media3: `TransitionProgramTest` y `TransitionLoopTest` pasan las 8 pruebas, incluida una nueva de la cola de la reverberación.
- `OndaPlaybackService` y `OndaPlugin` no se compilan aquí: los compila el CI.
- Capturas en el navegador (Pixel 7 emulado) con una página temporal que no se subió: editor, hoja deslizable, Personalizar, ajuste con minimapa y rejilla, hoja de velocidad y transición en directo. Corrigieron dos cosas: los puntos de la hoja rebotaban al pasar de una a otra, y los puntos dibujados salían ovalados.

**Sin comprobar:** el sonido en un teléfono real: la reverberación, la velocidad por canción y el cambio en vivo de la vista previa.

**Sigue:** que el usuario lo pruebe en ONDA Test.

## 2026-12-21 · Mix como el de Spotify: editor nuevo, bucles y velocidad a mano

El usuario mandó dos videos de las playlists mezcladas de Spotify y pidió «la fase 1 y 2» para probarlas en el teléfono.

**Hecho (solo ONDA Test, con `useChannel()` / `<OnlyOn>`):**

- **Lista del Mix** (`PlaylistMixPanel`): cada canción muestra BPM y clave Camelot con su color; la píldora de la transición lleva ✓ si tempo y tonalidad combinan y ⚠ si no. Los datos salen solo de la caché de análisis con `Onda.cachedAnalyses` (método nuevo): no pide nada a YouTube y lo no analizado no se muestra.
- **Editor nuevo** (`TransitionEditor` en ONDA Test): filas Volumen, Ecualizador, Filtro, Efectos, Bucles, Duración, Beatmatching y Velocidad; cada una abre una hoja con ✓ en la opción elegida (`src/components/mix/MixSheets.tsx`). Filtro y efecto van por separado (9 filtros, eco); los programas antiguos pasan su filtro de `fx` a `filter` al editarlos. Volumen «Personalizado»: 5 puntos por canción que se arrastran. Velocidad de −30 % a +30 % cuando el beatmatching está apagado. Sugerencias: canciones de la playlist que combinan con la que sale; al tocarlas se escucha esa transición sin guardarla.
- **«Transición en directo»** en el reproductor: las dos portadas mientras A y B suenan juntas (`mixLive`, `mixIncomingIndex` en el estado nativo; `mixIncoming` en `PlayerApi`).
- **Motor Java:** bucle de 1 a 16 pulsos en `TransitionFxAudioProcessor` (graba, repite y funde 256 muestras en cada vuelta); `TransitionProgram` lee `filter`, `loopBeats`, `curve` y `speedPct`; `speedFor()` decide entre beatmatching y velocidad a mano. Al terminar la transición se apagan el bucle y la velocidad.
- **Paridad TS/Java:** tabla compartida `android/app/src/test/resources/transition-parity.json` generada desde `tests/transition-parity-cases.ts`; `TransitionProgramTest` la compara en Java.

**Comprobado:**

- lint 0 errores (6 avisos de siempre), tipos sin errores, `npm test` 1312 pruebas sin fallos. Nuevas: `TransitionEditor.v2.test.tsx` (hojas, ✓, filtro y eco a la vez, bucle, curva y velocidad se guardan; compatibilidad y sugerencias) y `tests/transition-parity.test.ts`.
- Java en local con javac 21 y sustitutos mínimos de Media3: `TransitionProgramTest` (4) y `TransitionLoopTest` (3) pasan. La prueba del bucle encontró un chasquido al pasar de grabar a repetir (salto 0,47 frente a 0,0065); corregido, queda 0,0086.
- El editor se vio en el navegador (Pixel 7 emulado) con una página temporal que no se subió.

- CI (primera vuelta): compiló todo, pero 3 de 236 pruebas Java fallaron porque el `org.json` de `android.jar` está vacío en las pruebas JVM. Se añadió `testImplementation "org.json:json"`.

**Sin comprobar:** el sonido en un teléfono real.

**Sigue:** que el usuario pruebe en ONDA Test y diga qué ajustar.

## 2026-12-21 · Los modos de reproducción en el aleatorio junto al play

El usuario pidió simplificar el tipo de lista con el botón que está al lado de reproducir.

**Hecho (solo ONDA Test):**

- El aleatorio junto al play (`ShuffleToggle`) abre la hoja «Modo de reproducción»: Orden normal, Aleatorio Variado, Inteligente (2+1), Modo Temática y Full Random. El icono y el color del botón muestran el modo activo. Atrás cierra la hoja.
- En Playlist y Tus me gusta desaparece la fila de modos (`PlaylistModeBar besidePlay`), pero se sigue registrando la lista canónica.
- Álbum, mix, descargas y DJ Livi, que no tienen aleatorio junto al play, conservan el botón único con menú.
- La lógica de los modos está en `usePlaylistModes()`, compartida por los dos botones.
- La app oficial y la web no cambian.
- Las letras: el usuario avisó de que ya se arreglaron por otra vía; no se tocó nada.

**Comprobado:** lint 0 errores (6 avisos de siempre), tipos sin errores, `npm test` 1304 pruebas sin fallos. Prueba nueva: `src/components/CollectionControls.modes.test.tsx`.

**Sin comprobar:** la hoja en un teléfono real; no se vio en el navegador porque solo aparece en ONDA Test.

**Sigue:** el usuario mandó dos videos sobre las playlists mezcladas de Spotify (BPM y clave por canción, editor de transiciones). Se le propone el plan antes de implementarlo.

## 2026-12-21 · Canales, botón único de modos y unión con `neutron`

Trabajo en la rama `claude/upbeat-knuth-aep5d9`, que parte de `main` (`4caa8de`) e incorpora `neutron` (`f1a429c`) sin conflictos.

**Hecho:**

- **Canales** (`src/lib/channel.tsx`): `android-test` (ONDA Test), `android` (app oficial) y `web` (PC). `<OnlyOn>`, `useChannel()` e `isOn()` limitan un cambio a uno o varios canales. El Laboratorio usa la misma detección. Guía en [CANALES.md](CANALES.md).
- Motivo: onda-music `main` se incorpora entero en spotv3 `master` (la web de `spotv3.vercel.app`), así que lo marcado «solo ONDA Test» llegaba también al PC.
- **Los cuatro modos de reproducción en un solo botón** (D-07), solo en ONDA Test. El botón muestra el modo activo y abre un menú con Aleatorio Variado, Inteligente (2+1), Modo Temática, Full Random y «Orden original». La app oficial y la web siguen con los cuatro botones.
- **Textos oscuros:** la causa real la corrigió `neutron` (color `base` → `canvas`). De esta rama quedan, para todos los canales, `color-scheme: dark` (para que el modo oscuro forzado de algunos teléfonos no recoloree textos) y texto blanco explícito en las tarjetas del panel de reproducción.
- **Aviso en CI** (`.github/scripts/check-channels.sh`): si un commit dice «solo ONDA Test» y cambia la interfaz sin `OnlyOn`/`useChannel`, sale un aviso. No bloquea la compilación.

**Comprobado:**

- Tras unir `neutron`: lint 0 errores (6 avisos de siempre), tipos sin errores, `npm test` 1300 pruebas sin fallos.
- Pruebas nuevas: `src/lib/channel.test.tsx` (canales y `OnlyOn`), `ui.playlist-mode-bar.test.tsx` (menú de ONDA Test) y `ui.playlist-mode-chips.test.tsx` (botones clásicos fuera de ONDA Test).
- El aviso de CI salta con el commit `e44f01e`, que cambiaba la interfaz sin `OnlyOn`.
- El APK se compila en GitHub Actions; en esta sesión no hay SDK de Android ni acceso al PC.

**Sin comprobar:** el menú y los textos en un teléfono real. Esta rama no publica: el APK de ONDA Test solo sale de `main` con `[apk-test]`.

**Publicado:** el usuario pidió publicarlo en ONDA Test y que, desde ahora, cada cambio de prueba se publique ahí; la app oficial (`[apk]`) solo cuando lo avise. Se pasó a `main` con `[apk-test]`.

**Sigue:** probar en el teléfono; decidir D-07 (llevar el botón único a la app oficial y la web) y D-08 (rama propia para la web en spotv3).

## 2026-12-21 · Fallos que reportó el autor de ONDA

El autor de ONDA pasó una lista de fallos. `origin/main` no tenía cambios nuevos (sigue en `4caa8de`).

**Hecho:**

- **Tirón entre canciones con crossfade, también sin conexión.** Si el archivo dura un poco menos de lo que dice su cabecera, o el pulso del servicio llega tarde, el deck viejo saltaba solo a la canción siguiente antes de acabar el fundido. Ese salto cancelaba el crossfade: se cortaba la canción entrante, que ya sonaba desde hacía segundos, y volvía a empezar desde 0. Ahora ese salto completa el fundido (`finishCrossfade`) y el fundido acaba 400 ms antes del final anunciado.
- Al terminar un crossfade no se actualizaban la notificación (el corazón de «me gusta»), los recientes ni las letras del coche para la canción nueva. Ya se actualizan.
- **Demora al empezar a sonar.** Lo único de `neutron` que toca el arranque es la comprobación de identidad de YouTube: una petición del último byte, una vez por identidad. Si no daba una respuesta clara, se repetía en cada canción y podía sumar hasta 6 s. Ahora espera 2 s como máximo y, tras dos respuestas dudosas, no vuelve a preguntar. No se ha medido en un teléfono.
- **El buscador de Descargas tocaba otra canción.** El número de fila de la lista filtrada se usaba sobre la lista completa. Pasaba lo mismo en una playlist con aleatorio y la tabla filtrada u ordenada.
- **El DJ usaba la cola actual o creaba listas vacías.**
  - «Crea una playlist llamada Viaje con canciones de carretera» guardaba la cola actual. Ahora crea «Viaje» con canciones de carretera.
  - «Algo parecido pero de los 90 / más tranquilo / en inglés» ponía la radio de lo que suena. Ahora manda lo que va después de «pero».
  - «Agrega 10 canciones de Feid a la cola» buscaba un título; ahora es una sesión.
  - «Música para una fiesta» ya no pide una sola canción.
  - Se reconocen más formas de los ánimos: «tranquilas», «románticos», «calmada»…
  - Las listas del DJ, de la IA, de la cola y del historial se creaban vinculadas a Spotify. Si llevaban una canción que solo está en YouTube, no se añadía ninguna y la lista quedaba vacía. Ahora se crean solo en ONDA en ese caso, como ya hacía la pantalla de gustos.
- **Textos negros.** El color de fondo se llamaba `base`, como el tamaño de letra `text-base`. Tailwind generaba `text-base` como color negro en lugar de tamaño, y 26 textos (títulos de tarjetas, Ajustes, Inicio, Cola, Créditos…) salían negros sobre fondo oscuro. El color pasa a llamarse `canvas`.
- **Botones táctiles.** La utilidad `tap` da 44 px de zona táctil a 22 botones de 24–32 px sin cambiar cómo se ven.

**Comprobado:**

- Pruebas nuevas: intérprete del DJ y `localOnly` en cada `createPlaylist` (`tests/dj-requests.test.ts`), buscador de Descargas, ningún color con nombre de tamaño de letra, el crossfade (prueba de texto) y la identidad con respuestas dudosas (Java).
- Java con Gradle en este PC: 229 pruebas, 0 fallos.
- Lint: 0 errores y 6 avisos, los de siempre. Tipos sin errores.
- `vite build` del móvil: `.text-base` vuelve a ser tamaño de letra y ya no aparece `color-base`.
- Zona táctil medida en Chrome sin ventana, con puntero grueso: botón de 32 px dibujado y 44 px que responden.
- Tanda web completa, en dos mitades: 1285 pruebas. Falló una del historial que esperaba `createPlaylist` sin el ajuste `localOnly`; se actualizó y, repetida, pasa.

**Sin comprobar:** nada de esto se ha probado en un teléfono. El crossfade y la demora necesitan escucharse y medirse en uno.

**Sigue:** D-07, cómo unificar el aleatorio.

## 2026-12-20 · Letra sincronizada cuando Spotify solo da el texto

**Hecho:**

- Si Spotify da la letra sin tiempos, `/api/lyrics` busca la sincronizada en LRCLIB. Si no existe, tarda más de 4 segundos o falla, se queda la de Spotify.
- Solo se busca cuando se conoce la duración, para no usar los tiempos de otra versión de la canción.
- El teléfono ya no cambia una letra sincronizada guardada por otra sin tiempos.

**Comprobado:**

- Tanda completa: 1272 pruebas web y 228 Java sin fallos. Lint y tipos, sin errores.
- En este PC, Vitest solo arranca si la carpeta se abre como `D:\`, con mayúscula. Con `d:\` falla con «Cannot read properties of undefined (reading 'config')».

**Sin comprobar:** con cuántas canciones reales ayuda, porque hace falta una sesión de Spotify. La búsqueda en LRCLIB solo funcionará cuando se despliegue el servidor.

**APK:** `apk/ONDA-Test-1.1.167.apk`, con esta corrección y la del botón Atrás. El usuario va a pasar a un amigo el 1.1.164 para probar en un teléfono lo de YouTube.

**Sigue:** las ideas que quedan en los pendientes.

## 2026-12-20 · Atrás, teclado y lectura de textos

**Hecho:**

- Diez ventanas ignoraban el botón Atrás de Android: la app cambiaba de pantalla o se minimizaba con la ventana abierta. Eran buscar por audio, dedicar, historial de dedicatorias, tarjeta para compartir, crear playlist, editor de transiciones, visualizador, modo inmersivo del álbum, revisar respaldo y guardar la cola. Ahora Atrás hace lo mismo que su botón Cerrar.
- `useDismiss` une Atrás y Escape. Siete ventanas que no se cerraban con Escape, incluida la del Jam, ya lo hacen. Con varias abiertas, solo se cierra la de encima.
- Once campos y dos botones sin nombre para el lector de pantalla ya lo tienen. Las ventanas del Jam y de dedicar se anuncian como diálogos.
- El foco del teclado se ve también en listas, cuadros de texto y secciones desplegables.
- El gris más oscuro de los textos pasa de `#6a6a6a` a `#8b8b8b`: el contraste mínimo sube de 2,87 a 4,5.
- `tests/accessibility.test.ts` falla si aparece una ventana a pantalla completa sin Atrás, un gris poco legible o un control sin foco visible.

**Comprobado:**

- Tanda completa: 1269 pruebas sin fallos. Lint y tipos, sin errores. No hubo cambios en Java.
- En Chrome, con la interfaz del APK: dedicar y la tarjeta para compartir se abren, muestran el foco y se cierran con Escape, sin errores en consola.

**Sin comprobar:** el botón Atrás en un teléfono. Las pruebas lo simulan.

**Sigue:** buscar la letra sincronizada cuando Spotify solo da el texto.

## 2026-12-20 · Pruebas en todas las rutas de API

**Hecho:**

- `health`, `lab/weather`, `lyrics` y `recognize` ya tienen pruebas. Eran las últimas rutas sin ellas.
- Los chubascos de nieve (códigos 85 y 86) ya cuentan como nieve en la música según el clima. Antes salía «Frío» o «Nublado».

**Comprobado:**

- Tanda completa: 1262 pruebas sin fallos. Lint y tipos, sin errores. No hubo cambios en Java.
- El ajuste `offset` de las letras se suma, al revés que en el formato LRC. No se cambió: ninguna de 299 letras reales de LRCLIB lo usa y una prueba fija el comportamiento actual.

**Sigue:** las ideas que quedan en los pendientes.

## 2026-12-20 · Letras a medio traducir

**Hecho:**

- Si una línea no se podía traducir, el servidor devolvía el original y el teléfono lo guardaba como traducción. Ahora llega como `null`: se ve el original y se vuelve a pedir solo esa línea la próxima vez.
- La traducción guardada lleva una huella de la letra. Si la letra cambia de proveedor, se traduce de nuevo en vez de descolocarse. Las traducciones guardadas antes se piden otra vez.
- Las versiones anteriores de la app siguen funcionando con el servidor nuevo: ante un `null` muestran el original.
- `auth/callback`, `translate`, `mobile/update` y `mobile/apk` ya tienen pruebas. En el inicio de sesión y en las actualizaciones no aparecieron fallos.

**Comprobado:**

- Tanda completa: 1241 pruebas sin fallos, más 13 nuevas de actualizaciones. Dos archivos no arrancaron por la carga del PC y se repitieron aparte. Lint y tipos, sin errores. No hubo cambios en Java.
- Se miró si LRCLIB deja sin letra a canciones por el álbum o por el sufijo «Remastered». Con 11 canciones y 10 títulos remasterizados reales, solo faltó «Tengo Ganas», de Andrés Cepeda, que tampoco apareció de otras maneras. La ruta de letras no se cambió.

**Sin comprobar:** un teléfono y el servidor desplegado.

**APK:** `apk/ONDA-Test-1.1.164.apk`, compilado con esta corrección y la de la copia en la nube.

**Sigue:** pruebas para las demás rutas de API que no tienen.

## 2026-12-20 · Copia en la nube con mucha música

**Hecho:**

- El teléfono reservaba 3,5 MB para playlists sin contar el historial, que lleno ocupa unos 2,9 MB. La suma superaba el límite de 5 MB del servidor y el de 4,5 MB de Vercel, y no se sincronizaba nada.
- `fitMusicSyncState` mide el tamaño real y envía lo más reciente que cabe. Se usa al enviar y al responder. Los ajustes, los borrados y las colas guardadas van siempre.
- La nube guarda la combinación completa. Como cada parte combina lo que recibe, lo omitido no se borra. La pantalla avisa cuando no cabe todo.
- Se descartó una sospecha: con el código actual, una copia guardada siempre pasa la validación, así que no se sustituye por error.

**Comprobado:**

- Con 5.000 escuchas y 20 playlists de 400 canciones, la copia pasa de más de 5 MB a menos de 4,2 MB y el servidor la acepta.
- `music-sync` ya tiene pruebas de combinación, tamaño, origen, cuenta y borrado.
- Tanda completa: 1229 pruebas sin fallos. Lint y tipos, sin errores. No hubo cambios en Java.

**Sin comprobar:** el límite de Vercel con un envío real y una base de datos de verdad.

**Límite conocido:** un dispositivo nuevo no recibe las playlists más antiguas si la copia completa no cabe en una respuesta.

**Sigue:** pruebas para las demás rutas de API que no tienen.

## 2026-12-20 · Otra canción del mismo disco y radio vacía

**Hecho:**

- En canciones que se llaman como su álbum podía sonar otra del mismo disco: al pedir «After Hours» se aceptaba «Faith». El nombre del álbum contaba como si fuera el título. Corregido en la web y en Android.
- La web no restaba puntos a reacciones, tutoriales ni letras, y Android sí. Ahora usan las mismas listas de palabras, y `scorer-parity.test.ts` falla si dejan de coincidir.
- Al subir `SongScorer.VERSION` a 14, cada teléfono vuelve a buscar una vez las canciones que ya tenía emparejadas. Las descargas no cambian.
- El servidor ya no guarda una radio vacía.
- `HedgedOpenTest` falló una vez con el PC cargado porque contaba milisegundos. Ahora espera a que salgan las dos conexiones.

**Comprobado:**

- Las dos puntuaciones dan el mismo resultado en 255.195 casos generados. Antes diferían en 36.619, y en 5.003 cambiaba si el video se aceptaba.
- Con búsquedas reales de diez títulos de disco, dejan de aceptarse «Faith», «ME!» y «Corazón», y las canciones correctas siguen elegidas.
- Pruebas Java en el PC: 228 sin fallos.
- Tanda completa: 1222 pruebas sin fallos. Lint y tipos, sin errores.

**Sin comprobar:** un teléfono y el servidor desplegado.

**Límite conocido:** si el título del video menciona el disco, como «Lithium (Nevermind full album playlist)» al pedir «Nevermind», todavía se acepta.

**APK:** `apk/ONDA-Test-1.1.162.apk`, con la misma firma que el 1.1.158 y el 1.1.161 de este PC.

**Sigue:** pruebas para las rutas de API que no tienen.

## 2026-12-20 · Identidades de YouTube que cortan el audio

**Hecho:**

- Al revisar el servidor apareció un resultado que contradecía el diagnóstico del día 19. Una prueba con 15 identidades mostró la causa real: algunas entregan enlaces que se cortan. Se reescribió el [diagnóstico](DIAGNOSTICO-YOUTUBE.md).
- Android comprueba cada identidad nueva y la cambia si corta. Antes la reutilizaba una hora, también al reintentar.
- El servidor envía identidad y comprueba el último byte del enlace, no el primero.
- Con una restricción de edad ya no se lanza el extractor completo.

**Comprobado:**

- El extractor real de ONDA, en este PC, con 12 identidades nuevas y dos intentos: 11 dieron canciones enteras y una agotó los intentos. Después se subió a tres, sin repetir esta prueba.
- La ruta `/api/yt/audio` en local: tres canciones, las tres enteras. Con la configuración anterior, YouTube rechazó las dos que se probaron.
- Pruebas Java en el PC: 227 sin fallos, y otra vez sin fallos tras el último ajuste.
- Tanda completa: 1210 pruebas sin fallos. Lint y tipos, sin errores.

**Sin comprobar:** un teléfono, la red del autor y el servidor desplegado.

**APK:** `apk/ONDA-Test-1.1.161.apk`, compilado desde `4a34bd1`. Lleva la misma firma que el 1.1.158 de este PC, así que se instala encima de él.

**También:** se actualizaron el README y las guías de Android y versiones, que mandaban a descargar un APK que el CI ya no deja (P-08).

**Sigue:** esperar la prueba en el teléfono. Los pendientes que quedan dependen de una decisión o de medir en un teléfono.

## 2026-12-20 · Tokens de Spotify y modo aleatorio (P-06 y P-12)

**Hecho:**

- La caché de tokens usa un hash de la sesión completa. Antes usaba un trozo, y dos cuentas parecidas podían compartir token. También tiene un tope de 500.
- `perceivedShuffle` recorre las canciones una vez por elección, no tres.

**Comprobado:**

- El aleatorio da el mismo orden que la versión anterior en 1728 combinaciones con las mismas semillas.
- Medianas de 7 repeticiones alternadas con 4000 canciones: un solo artista, de 873 a 402 ms; un artista y un álbum, de 1127 a 475 ms; 200 artistas, sin cambio apreciable.
- Tanda completa: 1206 pruebas sin fallos. Lint y tipos, sin errores.

**Sin comprobar:** los tiempos en un teléfono.

**Sigue:** P-10 y P-11, que son los que afectan a los bloqueos de YouTube.

## 2026-12-20 · Origen en Jam y Wrapped en grupo (P-04 y P-05)

**Hecho:**

- Los `POST` de `jam` y `wrapped-party` rechazan con 403 las peticiones de otras webs o sin origen.
- `request-security.ts` usa la lista de orígenes de `cors.ts`. Antes tenía otra, con cuatro orígenes que CORS no aceptaba.
- La app Android ya enviaba el origen desde el primer commit del repositorio, también en las peticiones de Jam en segundo plano. Una prueba nueva lo vigila.

**Comprobado:** pruebas nuevas de origen para las dos rutas y la tanda completa de la entrada anterior.

**Sin comprobar:** un Jam entre dos teléfonos contra el servidor desplegado.

**Sigue:** P-06 y P-12.

## 2026-12-20 · Enlaces de audio caducados (P-02)

**Hecho:**

- Empezó el modo nocturno, con el PC en buen estado.
- Las rutas `/api/yt/audio` y `/api/yt/stream` comparten una caché que lee la caducidad del enlace. El servidor lo guardaba 4 horas, la CDN hasta 28 y la web otras 4, cuando dura unas 6.
- `fresh=1` saca un enlace nuevo y `quality` elige la calidad de la descarga. Antes se ignoraban.

**Comprobado:**

- Pruebas nuevas de la caché y de las dos rutas, lint y tipos, sin errores.
- Tanda completa con el PC cargado: 1185 pruebas pasaron y una falló. Dos archivos no arrancaron y, repetidos aparte, pasaron.
- La que falló mide la velocidad del modo aleatorio, que no se tocó. Repetida sola tardó entre 2,2 y 11,3 segundos según la carga, con un límite de 3 (P-12).

**Sin comprobar:** el efecto en el servidor desplegado, que además sigue rechazado por YouTube (P-10).

**Sigue:** P-04 y P-05, que van juntos.

## 2026-12-20 · APK de ONDA Test compilado en el PC

**Hecho:** se compiló ONDA Test 1.1.158 desde `4cce2ca`, con las dos correcciones. Está en `apk/ONDA-Test-1.1.158.apk`, que Git ignora. Hubo que instalar el NDK 27.3.13750724 en `D:\Android\sdk`.

**Comprobado:**

- El paquete es `app.onda.music.test`, la firma es válida y la corrección de la restricción de edad está dentro.
- El CI de `4cce2ca` terminó bien: 221 pruebas Java sin fallos y la prueba de reproducción sin conexión en el emulador.

**Sin comprobar:** el APK en un teléfono.

**A tener en cuenta:** lleva la firma de este PC, distinta de la del CI. No se instala encima de un ONDA Test publicado: hay que desinstalarlo antes, y eso borra sus datos. La app oficial no se toca. Por la misma razón, tampoco acepta las actualizaciones publicadas.

**Sigue:** P-02.

## 2026-12-20 · Cerrar sesión en Android (P-01)

**Hecho:** `/api/auth/logout` acepta `POST`, comprueba el origen y borra las cookies con los mismos atributos con que se crearon. Antes la app recibía un error y la cookie de Spotify podía quedarse en el teléfono.

**Comprobado:** 8 pruebas de las rutas de sesión, lint de la carpeta y tipos del proyecto, sin errores.

**Sin comprobar:** el cierre de sesión en un teléfono contra el servidor desplegado.

**Sigue:** P-02.

## 2026-12-19 · Por qué YouTube restringe la reproducción

**Hecho:**

- Se comparó ONDA con Sonora y se probaron los clientes de YouTube de ambos. El resultado está en el [diagnóstico](DIAGNOSTICO-YOUTUBE.md).
- ONDA anunciaba un bloqueo de toda la red cuando una canción tenía restricción de edad. Ahora la salta, avisa del motivo y no frena las precargas.
- En las descargas, una canción con restricción de edad muestra ese motivo y no un error genérico.
- Tres pruebas fallaban en Windows por los saltos de línea CRLF. Ahora los normalizan al leer.

**Comprobado:**

- Antes del cambio: lint sin errores (6 avisos) y tipos sin errores.
- Tanda completa de pruebas con el PC muy cargado: 1101 pasaron, 24 fallaron y 6 archivos no arrancaron. Repetidos aparte, con un solo proceso y más tiempo, pasaron todos. Los fallos eran por lentitud, por CRLF y por una prueba que esperaba el código anterior al cambio.
- Lint de las pruebas modificadas y tipos del proyecto, sin errores después del cambio.

**Sin comprobar:**

- Las clases y pruebas Java: las compila GitHub Actions tras el push.
- El comportamiento en un teléfono.

**Sigue:** revisar el resultado del CI, P-01 y P-02. Publicar la corrección espera a D-05.

## 2026-12-19 · Auditoría y documentación de trabajo

**Hecho:**

- Se creó la rama `neutron` desde `4caa8de`, con un commit inicial vacío (`399356d`).
- Se revisó el proyecto: interfaz, reproductores, rutas de API, servicios de Spotify y YouTube, código Android, pruebas y CI. Los módulos centrales se leyeron por dentro; de otros, sobre todo pantallas y efectos de audio, solo su estructura.
- Se escribieron `CLAUDE.md`, la arquitectura, el diccionario, los pendientes, el modo nocturno y esta bitácora.
- Se añadió `scripts/salud-pc.ps1`, que muestra el estado del PC sin cambiar nada.
- No se modificó el código de la app. Los hallazgos están en pendientes, de P-01 a P-09.

**Comprobado:**

- Los métodos del diccionario existen en el código, buscados por nombre.
- `npm ci` terminó bien, en 21 minutos por la carga del PC.

**Sin comprobar:**

- El estado inicial de lint, tipos y pruebas: se estaba ejecutando al escribir esta entrada.
- La compilación de Android y las pruebas Java. Aquí se anotó que el PC no tenía las herramientas, y era un error: solo se miró el `java` del PATH.
- Los hallazgos salen de leer el código; ninguno se ha reproducido en un teléfono.

**Sigue:** anotar el resultado de las comprobaciones y empezar la tarea que escriba el usuario.
