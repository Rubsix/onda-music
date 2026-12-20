# Actualizar ONDA sin sorpresas

## Qué se actualiza solo desde Vercel

| Cambio | ¿Otro APK? |
| --- | --- |
| API, metadatos, rutas de backend, correcciones del servidor | Normalmente no: publica el backend, manteniendo su contrato compatible |
| Redis/Jam y configuración del servidor | No, mientras la API siga siendo compatible |
| Pantallas, botones, estilos, React del shell móvil | Sí: el shell está dentro del APK, no visita la web como una página remota |
| Media3, descargas, extractor, permisos, Capacitor | Sí |
| Dominio del backend | No: cámbialo en Ajustes; por seguridad se cierra la sesión |

No basta con cambiar la apariencia de la página en Vercel para cambiar el diseño del APK instalado. Se conserva así el arranque y la reproducción offline. El feed del backend puede avisar y descargar un APK completo, pero no ejecuta código remoto ni instala en silencio: Android verifica la firma y solicita confirmación.

## Flujo normal

1. Cambia y prueba el código en la rama que uses para desarrollo. No hace falta fusionar producción para construir un APK de prueba.
2. Para backend, despliega en Vercel la versión deseada. Mantén las rutas/campos que consume el APK; si rompes la API, versiona el contrato y conserva la versión anterior mientras actualizas clientes.
3. Para móvil, aumenta `versionCode` y `versionName` en `android/app/build.gradle`.
4. Push: GitHub Actions ejecuta pruebas, build y sync. Para publicar el APK en Releases, el commit de la rama principal lleva `[apk]` o `[apk-test]`.
5. Instala el APK nuevo encima del anterior **con el mismo application ID y la misma firma**. Android normalmente conserva sesiones, descargas y datos; los cambios de esquema necesitan migraciones, no borrar almacenamiento.

La firma correcta y la compatibilidad/migraciones son tan importantes como que compile. Un `versionCode` nuevo no soluciona una firma distinta.

## Firma debug persistente a partir de 1.0.2

Los APK 1.0/1.0.1 se generaron con la firma efímera del runner. Esa clave anterior no se conservó y no se puede reconstruir desde el APK. Por tanto, **esta primera transición puede exigir una desinstalación**, que elimina todos los datos privados. Antes exporta las descargas disponibles y respalda lo que quieras conservar; no desinstales si aún no estás preparado.

El workflow nuevo conserva la firma de prueba en el artefacto **privado** `ONDA-debug-signing` y la restaura en siguientes builds de la misma rama. No se guarda en Git, ni se mezcla con una firma de producción. Si la restauración falla/caduca, CI no la sustituye silenciosamente.

Los artefactos tienen retención limitada (90 días para esa copia). **Para conservar la firma a largo plazo:** descarga una copia de `ONDA-debug-signing`, guárdala en un lugar privado y añade su archivo codificado en base64 al secret de GitHub `ONDA_DEBUG_KEYSTORE_BASE64` desde Settings → Secrets and variables → Actions. El workflow prioriza ese secret. No pongas la clave ni su base64 en el código, chat, issues o URLs. Es una clave debug con alias/password estándar `androiddebugkey`/`android`, no apta para una publicación en producción.

Si eliminas todas las copias de la firma o cambias de rama sin restaurarla, no hay garantía de actualización in-place. Para una publicación real, prepara una firma/clave de subida de producción y un proceso de distribución separado; no reutilices la clave debug.

## Cambios de rendimiento 1.0.2

- Correspondencias canción → video guardadas (solo ID/fecha, hasta 300), para no repetir búsquedas al volver a escuchar.
- Caché temporal de enlaces verificados compartida por reproducción, precarga y descargas, con TTL/invalidez y un solo trabajo en vuelo por canción.
- Precarga de primeras pistas visibles y dos siguientes, con un trabajador y cola de tres; no descarga toda la playlist ni cambia lo que suena.
- Inicio de streaming con 500 ms de buffer; se conserva buffering posterior para estabilidad.

La primera canción nunca resuelta aún depende de la red, respuestas del extractor y verificaciones. No se garantiza un tiempo fijo ni reproducción instantánea si el proveedor está bloqueado. La precarga usa red/datos para resolver enlaces y verificar unos bytes; los archivos offline no la necesitan.


## Carga fría y diagnóstico · 1.0.3

La caché de 1.0.2 no elimina la búsqueda/extracción de una canción nunca consultada. La nueva resolución abre una alternativa pública verificada 900 ms después de la ruta mantenida si esta no ha terminado. Gana la primera que entrega audio válido, no la primera respuesta HTTP. La alternativa resuelve las firmas públicas y el parámetro `n` con el intérprete NewPipe; no acepta páginas, DRM ni enlaces de pago. Al ganar se cancelan conexiones de la rama perdedora. Si la alternativa falla, la ruta mantenida sigue funcionando.

Las filas visibles ahora preparan solo la correspondencia de video; solo la pista siguiente prepara el audio completo (enlace + verificación, no descargar la canción entera). Esto reduce competencia por red con la pista elegida. Los fallbacks también evitan comprobar dos veces el mismo enlace. Se mantienen el buffer y los límites de archivos.

En Ajustes → Diagnóstico se muestran `timing.searchMs`, `timing.sourceMs`, `timing.totalMs`, `resolutionPath`, `cacheHit` y `lastPlayback.startupMs` (inicio de la pista hasta que Media3 notifica reproducción). Son tiempos del teléfono, sin URLs firmadas ni credenciales. Un `cacheHit` puede mostrar el tiempo original con que se obtuvo el enlace, distinto de la duración de la comprobación actual. Esto permite distinguir búsqueda lenta, proveedor lento y buffer/arranque; no garantiza un tiempo fijo en cualquier red.

1.0.3 usa la misma firma persistente que 1.0.2. Si ya tienes 1.0.2 con esa firma, normalmente se instala encima sin borrar datos. No desinstales para probar rendimiento.


## Diagnóstico de arranque · 1.0.4

El APK 1.0.4 separa, desde que se ordena reproducir: resolución local/de red, primera señal `STATE_BUFFERING`, apertura HTTP, primeros bytes, `STATE_READY` e `isPlaying`. También informa transferencias y bytes leídos. El informe incluye `startupTrackKey`, `currentTrackKey` y `lastPlaybackMatchesCurrent`, para descartar medidas de otra pista. Las métricas se limitan al reproductor principal (sin mezclar la precarga del crossfade) y no guardan ni muestran URLs firmadas o credenciales. Una reproducción offline mostrará que no hubo transferencia de red.

`startupMs` llega hasta `isPlaying`; BUFFERING, HTTP, primeros bytes, READY son tiempos transcurridos desde el comando de reproducción; `bufferingToReadyMs` y `readyToPlayingMs` muestran diferencias entre fases. `resolutionMs` mide solo la resolución de la URL utilizada por el playback. El `cacheHit` superior es de la comprobación rápida; `lastPlayback.cacheHit` describe por separado la URL usada al reproducir. Los subtiempos del extractor pueden reflejar la obtención original de un enlace cacheado. Son datos diagnósticos, no una garantía de duración ni una optimización de red. 1.0.4 conserva la firma debug persistente de 1.0.3; instala el APK encima, sin desinstalar ni borrar los datos privados.


## Búsqueda paralela y medición de transferencia · 1.0.5

La búsqueda fría de equivalencia canción→video ahora inicia el camino NewPipe y, si tarda 500 ms, prueba en paralelo el cliente público Innertube del teléfono. Solo se aceptan coincidencias que superen el umbral de similitud; al terminar la carrera se cancela la conexión perdedora. Si ambos caminos fallan, se mantienen los respaldos existentes. No se añaden proxies, autenticación ni descargas completas.

La telemetría etiqueta las transferencias con el intento de reproducción para ignorar callbacks tardíos de otra apertura, separa el inicio de la petición HTTP de su apertura y de los primeros bytes, y registra un rebuffer posterior a READY por separado del buffering inicial. El detalle de `resolution` es el de la reproducción; cuando el enlace ya estaba cacheado, la fila de arriba aclara que sus tiempos de búsqueda/fuente son los originales, no el tiempo de la comprobación rápida. Esto ayuda a evaluar el cambio; no afirma que la carga haya mejorado hasta medirla en el teléfono.

1.0.5 usa `versionCode` 6 y conserva la firma debug persistente de 1.0.3/1.0.4, por lo que puede instalarse encima sin desinstalar ni borrar datos.


## Biblioteca offline, tono y compatibilidad Wear OS · 1.0.11

- Las canciones siguen ocupando un solo archivo local aunque pertenezcan a varias playlists. “Todas las canciones” conserva una vista plana; “Playlists” agrupa por nombre y portada, respeta el orden guardado y permite quitar una canción de un grupo sin borrar el archivo compartido. Las descargas existentes continúan disponibles en Todas; la nueva asociación se guarda junto al registro actual, sin borrar archivos ni migrar la base.
- El reproductor nativo ofrece velocidad de 0.5× a 2× y tono independiente de −12 a +12 semitonos. Ambos parámetros persisten entre sesiones y se aplican a los dos reproductores durante el crossfade.
- El servicio Media3 anuncia el título, artista, álbum y portada mediante Android MediaSession. Wear OS puede usar esa sesión para mostrar “Ahora suena” y controles del teléfono; no se añade una app separada para el reloj. La visualización concreta debe comprobarse con el reloj conectado.

## Backend principal y sincronía con la web · APK 1.0.12

- El APK usa `https://spotv3.vercel.app` como backend principal predeterminado. Al actualizar desde versiones anteriores, un alias `*.vercel.app` guardado se migra al dominio principal; un servidor personalizado no perteneciente a Vercel se conserva. La sesión Spotify cifrada estaba ligada al origen anterior, así que se invalida y pide iniciar sesión otra vez; las descargas y otros datos locales permanecen.
- El chequeo de conexión acepta el estado actual del backend de producción (`ok` + `db`) además del contrato móvil versionado.
- Capacitor usa solicitudes HTTP nativas HTTPS para las llamadas del APK, manteniendo el shell local y evitando cargar la página remota dentro del WebView. Se conservan las mismas pantallas compartidas de la web.

Esta versión usa `versionCode` 13 y `versionName` 1.0.12. Mantiene el mismo application ID y la firma debug persistente; instala encima sin desinstalar ni borrar datos.

## Backend principal fijado en CI · APK 1.0.13

El flujo de compilación Android y la configuración empaquetada usan el mismo backend principal, `https://spotv3.vercel.app`, para evitar APKs que arranquen apuntando a un alias distinto. No cambia el contrato de la API ni la migración de datos descrita para 1.0.12.

Esta versión usa `versionCode` 14 y `versionName` 1.0.13. Conserva la firma debug persistente de la rama.

## Adaptación móvil de funciones web · APK 1.0.14

- Incorpora al shell Capacitor los cambios de biblioteca, búsqueda y ordenación, vistas de cola/perfil musical, Papelera, atajos e historial, mejoras de Jam y traducción de letras.
- Añade el Buzón de canciones: menú de pista, mensaje opcional anónimo, enlace de seis caracteres y página pública que no revela título, artista ni portada. Android comparte/abre enlaces mediante Capacitor; la API usa Postgres en Vercel para conservarlos entre instancias.
- Elimina topes artificiales de cantidad de descargas. Se conservan el máximo de 200 MB por canción, el espacio físico disponible y la concurrencia acotada de la cola.

Esta versión usa `versionCode` 15 y `versionName` 1.0.14. Mantiene el mismo application ID y la firma debug persistente de la rama; si el APK de CI recupera esa firma, puede instalarse encima sin borrar datos.

## Controles móviles y acceso al Buzón · APK 1.0.15

- En «Reproduciendo» quedan a la vista el temporizador, el ajuste de crossfade, el acceso directo a «Tus me gusta» y el selector «Añadir a playlist». Los selectores de crossfade/temporizador usan paneles anclados al viewport para no quedar recortados por el panel móvil.
- El selector de playlists muestra portada, usando la portada guardada de ONDA, la primera canción como respaldo o la imagen remota de Spotify.
- «Buzón de canciones» es una sección navegable de la app, con icono de regalo en la navegación móvil/escritorio y una búsqueda desde la que se puede dedicar una canción. También se puede abrir la dedicatoria de la canción actual desde «Reproduciendo».
- En velocidad/tono, los dos valores siguen siendo independientes; se muestra la edición local del deslizador y se aplica al soltar para no reconfigurar el procesador Sonic repetidamente durante el arrastre. No es una medición de calidad en un teléfono.
- Se mantiene la cola sin límite artificial de cantidad; el límite de 200 MB sigue siendo por archivo/canción. El espacio disponible y las cuotas de Cache Storage o del dispositivo son independientes y no se eluden.

Esta versión usa `versionCode` 16 y `versionName` 1.0.15. Mantiene el application ID y debe compilarse con la firma debug persistente de la rama para actualizar encima sin borrar datos.


## Selector de calidad y feed de actualizaciones · APK 1.0.21

- Ajustes de Android permite elegir **Bajo**, **Estándar** o **Alto** entre los streams que la fuente publique. Bajo usa el menor bitrate disponible, Estándar el más cercano a 128 kb/s y Alto el mayor. Si una canción solo ofrece un stream, las opciones pueden resolver al mismo archivo. No se convierte el audio; la preferencia se captura al crear una descarga y no altera archivos ya guardados ni crea una segunda copia de una canción.
- **FLAC** aparece desactivado porque las fuentes actuales de YouTube/Piped no ofrecen una fuente FLAC lossless comprobada. ONDA no convierte audio con pérdida a FLAC.
- Al iniciar Android consulta `GET /api/mobile/update?currentVersionCode=<código>` del backend configurado. Si hay una versión superior, puede descargar el APK en el almacenamiento privado de ONDA, mostrar progreso y comprobar SHA-256, package ID, `versionCode` y la misma firma que la app instalada. Después abre el instalador Android: la persona conserva la decisión final y no hay instalación silenciosa.
- La ruta del feed está implementada en esta rama, pero **no se activa en producción automáticamente**. Para publicar un feed, despliega la ruta del backend con autorización y configura en Vercel: `ONDA_ANDROID_UPDATE_VERSION_CODE`, `ONDA_ANDROID_UPDATE_VERSION_NAME`, `ONDA_ANDROID_UPDATE_SHA256`, `ONDA_ANDROID_UPDATE_APK_URL` y, opcionalmente, `ONDA_ANDROID_UPDATE_NOTES`. La URL debe apuntar directamente a un APK HTTPS en almacenamiento estable que controles, idealmente una ruta inmutable por versión (`onda-1.0.21.apk`). Calcula el SHA-256 del APK exacto que subirás (por ejemplo, `sha256sum app-debug.apk`) y usa su mismo `versionCode`/`versionName` de `android/app/build.gradle`.
- No uses el enlace temporal de **Artifacts** de GitHub Actions como alojamiento del feed: caduca. El artifact puede servir para descargar el APK durante la publicación, pero el feed requiere copiar ese binario a un bucket/servidor estable. La ubicación no está preconfigurada en este repositorio; mientras falte, el endpoint responde que no hay feed y la app no muestra un aviso falso.
- La versión de este código incrementa a `versionCode 22` / `versionName 1.0.21`. Para actualizar encima se necesita la misma firma persistente que tiene el APK instalado; el actualizador rechaza un APK con una firma distinta antes de abrir Android.

## Jam nativo en segundo plano · próxima compilación Android 1.0.22

- El MediaSessionService envía el heartbeat autenticado cada 2 segundos desde la cola y el estado real de Media3 cuando ONDA está en segundo plano; la interfaz no necesita mantener activos los temporizadores JavaScript del WebView.
- Los invitados reciben también los cambios de cola sin que su pista actual se reinicie. Al terminar Jam se cancela el emisor nativo.
- `versionCode` sube a **23** y `versionName` a **1.0.22** para la siguiente APK. Hay que comprobarlo en un teléfono con dos dispositivos y la pantalla del anfitrión apagada; esta edición de código no sustituye esa validación.

## Jam estable en segundo plano e invitaciones que abren la app · APK 1.0.26

- **Latidos Jam con pantalla apagada**: el heartbeat nativo del MediaSessionService corría con un `Handler` sin wake lock, así que con la pantalla apagada y la música pausada el CPU dormía y los latidos se detenían. Ahora el servicio mantiene un wake lock parcial (`onda:jam`, tope de 6 h y liberación explícita al terminar el Jam o cuando la interfaz vuelve a primer plano) mientras haya sesión Jam activa en segundo plano. Consume algo más de batería durante la sesión; no se adquiere fuera de un Jam en marcha.
- **El invitado ya no abandona la sala**: el servidor olvida un token de invitado tras unos 30 s sin sondeo (suspensión del teléfono, red caída). Antes, el reproductor nativo abandonaba el Jam al recibir `unknown_guest`. Ahora se reúne automáticamente con el código y el nombre guardados, renueva su token y sigue sincronizando sin tocar la interfaz. Solo abandona si la sala ya no existe o terminó. La app web conserva su propia recuperación al volver a primer plano.
- **Los enlaces de invitación abren directamente la app**: al abrir una invitación (`https://…/?jam=CÓDIGO`) en un navegador Android, la página intenta saltar a ONDA instalada mediante un URI `intent://` (esquema `onda://jam?code=…`), sin depender de la verificación de dominio de App Links ni de la huella publicada. Si la app no está instalada, el fallback del intent devuelve a la misma página con `noapp=1`, no se reintenta en bucle y el modal ofrece el botón «Abrir en la app» junto a la opción habitual de seguir en el navegador. El WebView del APK y otros sistemas no ejecutan este salto.
- **Verificación de dominio pendiente de despliegue**: los App Links verificados siguen siendo la vía ideal para abrir la app sin pasar por la página, pero `https://spotv3.vercel.app/.well-known/assetlinks.json` debe responder 200 con el JSON publicado en `public/.well-known/`. Al momento de este cambio responde 404: hay que redesplegar el backend con este código para que Android verifique el dominio; mientras tanto, el `intent://` anterior cubre la apertura.
- `versionCode` sube a **27** y `versionName` a **1.0.26**, con la misma firma debug persistente: instala encima sin desinstalar. Conviene comprobar en teléfono: anfitrión con pantalla apagada y música pausada, invitado que suspende y reanuda, y toque de invitación desde WhatsApp/Chrome con la app instalada y sin ella.

## Reparación de los modos de reproducción · APK 1.0.27

- **Síntoma**: al elegir Original, Aleatorio Inteligente, Temática o Full Random el modo volvía solo a Aleatorio Puro (o a Original), la cola se reescribía varias veces seguidas y las canciones saltaban sin llegar a sonar.
- **Causa**: tras añadir el botón de aleatorio a la notificación, la interfaz forzaba el cambio de modo cada vez que un snapshot nativo traía `shuffleEnabled` distinto de su estado. Esos snapshots llegan cada 500 ms, así que cualquier elección distinta de Aleatorio se revocaba en cuanto llegaba un snapshot aún sin aplicar el comando contrario; además el aleatorio nativo se restauraba de preferencias al abrir la app y forzaba el modo Aleatorio en el arranque.
- **Corrección**: el servicio expone ahora una secuencia (`shuffleSeq`) que solo avanza cuando el aleatorio se alterna desde el botón de la notificación; la interfaz solo reacciona a ese contador, nunca a un `shuffleEnabled` suelto. El estado nativo de aleatorio dejó de guardarse en preferencias (la cola persistida ya conserva el orden elegido), así que ningún arranque fuerza modos. El botón de la notificación sigue activando y desactivando el modo Aleatorio Puro y sincroniza la interfaz al volver.
- `versionCode` **28** / `versionName` **1.0.27**, misma firma debug persistente: instala encima. Conviene recorrer en el teléfono el ciclo completo Original → Aleatorio → Inteligente → Temática → Full Random y probar también el botón de aleatorio de la notificación.

## Búsqueda por voz, buzón con audio y Todo Random en el ciclo · APK 1.0.28

### Qué llega desde la web nueva (Master)

- **Reconocer la canción que suena**: botón de micrófono junto al buscador que
  graba una muestra corta y consulta el servicio de reconocimiento (AudD).
  Al acertar, rellena la búsqueda con título y artista para agregarla o buscarla.
- **Dedicatorias con audio propio en el buzón**: ahora puedes adjuntar un
  archivo de audio (hasta 4 MB) o un enlace HTTPS directo, recortar el
  fragmento de la canción (entre 5 segundos y 2 minutos) y el receptor ve
  letra sincronizada y preview instantáneo al abrir el enlace.

### Adaptación de la app a esas funciones web

- Los tres componentes (botón de voz, modal de dedicar y reproductor del
  buzón) hablan con el servidor a través de `apiFetch`, igual que el resto de
  la app nativa, para funcionar desde el shell Android.
- **Permiso de micrófono en Android**: `RECORD_AUDIO` en el manifiesto y la
  `MainActivity` ahora responde la petición del WebView concediendo el audio
  cuando el permiso está dado y mostrando el diálogo del sistema cuando no.

### Todo Random dentro del ciclo de modos

- El botón de modos del reproductor cicla ahora los 5: Original → Aleatorio →
  Inteligente → Temática → **Todo Random** → Original. Este modo consulta
  Spotify y puede tardar un poco más en responder; el indicador de carga lo
  muestra mientras llega.

### Para activar el reconocimiento de voz en el servidor

- Añade la variable `AUDD_API_TOKEN` (de AudD) a las Environment Variables del
  proyecto en Vercel y vuelve a desplegar la web. Sin ella el botón avisa de
  que la búsqueda por voz todavía no está configurada.

### Prueba recomendada

1. En Buscar, toca el micrófono y concede el permiso; acerca el teléfono a una
   canción sonando y comprueba que rellena la búsqueda.
2. Dedica una canción con un fragmento elegido y/o un audio propio, abre el
   enlace desde el navegador y verifica la preview y la letra.
3. Recorre el ciclo de modos hasta Todo Random y comprueba que arranca la cola.

## Paridad completa con la web de Master · APK 1.0.29

La aplicación se pone al día con TODAS las funciones de la web de Master
conservando la capa nativa Android (reproductor ExoPlayer, descargas,
ecualizador nativo, Jam con notificación de fondo, actualizador y ajustes).

### Funciones que llegan de la web

- **Descubrimiento diario** (`useDailyDiscoveries`): una selección de
  canciones recomendadas que se renueva cada día según tus gustos, guardada
  como playlist local con refresco automático cada N días.
- **Top de Spotify unido** (`spotify-top-tracks`): merged de tus más
  escuchadas a largo, medio y corto plazo sin repetir pistas.
- **Playlists con auto-refresco** (`playlist-refresh`): las playlists
  generadas (top Spotify o petición a DJ Livi) se actualizan por intervalo.
- **Mejoras de DJ Livi** (`dj-nlu` reforzado + sistema de dedo de TTS).
- **Diseño y rendimiento actualizados**: Home (sección de descubrimiento),
  barra lateral, Vistas de álbum/playlist/mix, buscar con historial,
  favoritos, biblioteca, ajustes de audio, reproductor web en página con
  ciclo de 5 modos incluido Todo Random.
- **Letras y traducciones mejoradas** en karaoke/panel + motor de
  recomendaciones renovado (innertube/piped más estables).
- Servidor: rutas `/api/dj`, `/api/translate`, `/api/yt/*`, proxy Spotify,
  salud y cierre de sesión actualizados a su última versión.

### Lo que se conserva (capa Android)

- Reproductor nativo ExoPlayer con los 5 modos en el ciclo rápido, colas
  Baraja/Semanales sincronizadas, ecualizador con bandas reales.
- Descargas y vista Offline con grupos, papelera, exportar, calidad
  configurable (mantiene el parámetro de calidad en las librerías comunes).
- Jam: sesiones persistentes, reintento como invitado, wake-lock, reacciones
  y las reparaciones de modo de reproducción de los APKs 1.0.27/1.0.28.
- Inicio sin conexión automático, ajustes del servidor, actualiza vía app,
  botón atrás nativo en panel y karaoke, y reconocimiento por voz con
  permiso de micrófono (requiere `AUDD_API_TOKEN` en Vercel).

### Prueba recomendada

1. Al abrir la app aparece la nueva Home con Descubrimiento diario.
2. El ciclo de modos incluye los 5 estados y no se revierte.
3. Jam, descargas, ecualizador y ajustes móviles siguen como estaban.

## Reparación: pantalla en blanco del APK 1.0.29 · APK 1.0.30

El APK 1.0.29 arrancaba en blanco: los archivos nuevos de la web importaban
`next/dynamic` y `next/script` directamente, y el shell Android (Vite, sin
runtime de Next.js) fallaba al evaluar los módulos durante el arranque.

- El reproductor web y la app usan otra vez los shims del shell
  (`@/lib/lazy-view` y `@/components/ExternalScript`), que ya existían y
  son compatibles con la carga dinámica y el script del iframe de YouTube.
- Red de seguridad: el build móvil redirige automáticamente cualquier
  import futuro de `next/dynamic` o `next/script` a esos shims (alias Vite),
  y un nuevo test (`tests/mobile-shell-imports.test.ts`) impide que vuelva a
  colarse un import de Next en los archivos del APK.

Queda incluida la paridad completa de funciones del APK 1.0.29.

## Reparación real de la pantalla en blanco · APK 1.0.31

La app seguía en blanco tras 1.0.30 porque el reproductor web nuevo usaba su
propio contexto interno de React, distinto del contexto compartido que llena
el reproductor nativo del APK. Los componentes leían el contexto vacío del
web y React abortaba el arranque.

- El reproductor web vuelve a llenar el `PlayerContext` compartido (el mismo
  que usa el reproductor nativo), y `usePlayer` vuelve a salir del módulo
  compartido: la interfaz lee el proveedor activo sin importar la plataforma,
  igual que antes de la fusión con Master.
- La interfaz compartida gana `restoredSession`/`resumeRestored` (el botón
  "Continuar donde ibas" de la web; en Android queda inactivo porque la sesión
  se restaura sola) y el web anuncia stubs del tono/velocidad que solo aplica
  el motor nativo.
- Nuevo test guardián (`tests/player-context-bridge.test.ts`) que impide que
  el gancho `usePlayer` vuelva a desconectarse del contexto compartido.

Incluye la paridad de funciones de Master (1.0.29) y los shims del shell
(1.0.30).

## Android 1.0.32 (versionCode 33) — atajos del launcher, volumen normalizado y safe-area

- **Pantalla/interfaz (fix)**: el port de Master había perdido la clase
  `onda-shell` de los contenedores raíz del shell — la única vía por la que
  `mobile/styles.css` resta los `safe-area-inset` al alto del layout. La app
  volvía a pintarse a pantalla completa y la barra inferior (reproductor +
  pestañas) quedaba **debajo de la barra de gestos de Android** ("los botones
  se ven muy abajo"). Se restauran las 3 raíces (`onda-shell`) y se añade el
  guardián `tests/mobile-safety-area.test.ts`.
- **Atajos del launcher (nuevo)**: pulsación larga sobre el icono de ONDA →
  *Buscar*, *DJ Livi* y *Descargas*. Abren la sección directamente incluso en
  arranque en frío (`onda://app/<vista>` → `onda:navigate`, con respaldo en
  `sessionStorage` si el shell aún no monta).
- **Normalización de volumen (nuevo)**: interruptor en el Ecualizador que
  nivela las canciones que suenan más bajas (+3 dB de realce vía
  `LoudnessEnhancer` nativo, encadenado al preamp existente; también aplica al
  grafo WebAudio en modo clásico). Persistido junto al EQ (`onda.eq`).
- Notificación → app: verificado que ya funcionaba (`setSessionActivity` con
  `PendingIntent` a `MainActivity`); tocar la notificación de reproducción
  abre/reanuda la app al frente.

## Android 1.0.33 (versionCode 34) — tono/velocidad restaurados + widget

- **Restaurado el control de velocidad y tono del usuario**: el port de Master
  había sobrescrito `NowPlayingPanel.tsx` y con él la única pieza de interfaz
  que exponía `setPlaybackTuning` (el motor nativo y la API seguían intactos,
  pero sin botón). Vuelve el botón de velocímetro junto al ecualizador con los
  deslizadores de Velocidad (0.5×–2×, sin alterar el tono) y Tono (−12 a +12
  semitonos, independiente), su botón Restablecer y la aplicación al soltar el
  control, exactamente como estaba. Guardián: `tests/playback-tuning.test.ts`.
- **Widget de pantalla de inicio (nuevo)**: reproductor con anterior /
  reproducir-pausar / siguiente y la canción en curso (actualización directa
  desde los eventos de ExoPlayer; tocar el widget abre la app).

## Android 1.0.34 (versionCode 35) — Buzón rescatado, widget vivo y velocímetro limpio

- **Auditoría de funciones enterradas** (como la del velocímetro): la pestaña
  **Buzón** había desaparecido — su archivo se borró en el port de Master y el
  cableado de MusicApp con él. Restaurado: archivo original de f1cbdec,
  import dinámico, pestaña con icono de regalo en la barra inferior (6 tabs),
  tipo de vista `buzon` y deep links `?buzon=1`/`?trash=1`. El resto de la
  auditoría (PlayerBar, NowPlayingPanel, PlayerApi, ajustes, nativo) salió
  limpia. Guardián: `tests/buzon-revival.test.ts`.
- **Widget v2**: dos caras con fundido cruzado al cambiar de canción,
  cronómetro en vivo con la posición, botón de Me gusta (corazón), portada
  con esquinas redondeadas y fondo degradado. Sigue abriendo la app al tocarlo.
- **Velocímetro con menos distorsión**: margen anti-clipping automático
  (−15% de volumen y −3 dB de realce del normalizador mientras velocidad/tono
  están activos; se suma al fundido suave que ya aplicaba Sonic).
- **Compartir canción**: botón en el panel "Reproduciendo" que abre el menú
  nativo de Android (comparte título, artista y enlace de Spotify).
- **Arranque más rápido**: inicializaciones de sesión/conectividad/descargas
  en paralelo + preconexión a los hosts de portadas y respaldo DNS del backend.

## Android 1.0.35 (versionCode 36) — Android Auto y temporizador mejorado

- **Android Auto (nuevo)**: ONDA aparece en la pantalla del carro. El servicio
  pasa de `MediaSessionService` a `MediaLibraryService` con árbol de
  navegación: *Cola actual* y *Descargas* explorables desde el carro, y los
  controles (play/pausa/anterior/siguiente) funcionan del tirón. Elegir un
  tema reconstruye el `MediaItem` reproducible igual que la app (resolver
  nativo incluido). Búsqueda por voz queda para una iteración futura.
- **Temporizador de sueño mejorado**: nueva opción *"Fin de la canción"*
  (pausa al terminar el tema actual) y el apagado por tiempo ahora hace un
  **fundido de 8 segundos** antes de pausar en lugar de un corte seco.

## Android 1.0.36 (versionCode 37) — Emparejamiento preciso y APK firmada de release

- **Algoritmo de emparejamiento canción↔video (SongScorer, v2)**: los dos
  buscadores (NewPipe e Innertube) ahora puntúan los resultados con las mismas
  reglas nuevas, **sin pedir ni un byte más a la red** (solo se evalúan título,
  canal y duración que ya llegaban):
  - **Rechazo duro por duración**: si el video difiere más de 30 s o 30 % de la
    duración pedida, se descarta. Esto mata el caso "busqué un podcast y sonó
    reguetón" (antes la duración solo restaba unos puntos).
  - **Penalización de versiones no pedidas**: en vivo, cover, slowed, karaoke,
    remix, acústica, instrumental, lyrics… restan fuerte si tú no las
    mencionaste: adiós a que suene "otra versión" de la canción.
  - Si la pista SÍ pide "En Vivo" (u otro descriptor), esa versión no se
    penaliza.
  - **Bonus de canal oficial** cuando el canal contiene al artista.
  - La huella del caché incluye la versión de las reglas: los emparejamientos
    viejos hechos con reglas flojas se recalculan solos.
  - Pruebas JVM nuevas (`SongScorerTest`) validan los casos en el propio CI.
- **APK firmada de release (nuevo artefacto `ONDA-Android-release`)**: se firma
  con la misma llave persistente del debug, así debug y release comparten
  identidad y **las actualizaciones instalan encima sin desinstalar**. Para
  distribución directa es suficiente; si un día se sube a Play Store se migraría
  a la clave de subida de Google (App Signing re-firma de todas formas).

## Android 1.0.37 (versionCode 38) — Menos espera al cargar (turboprecarga)

Mejoras sobre el sistema de precarga ya existente, sin cambios de red agresivos:

- **Las fuentes requete-verificadas ya no pagan otro viaje**: al reproducir una
  pista que la precarga acababa de verificar (< 90 s), se salta el probe HTTP
  del arranque. Antes TODO play desde caché pagaba una petición de red extra,
  que era el peaje oculto tras una precarga exitosa.
- **Primer play al abrir la app casi instantáneo**: tras restaurar la sesión se
  precargan la pista actual y las vecinas antes de tocar nada.
- **Retroceder sin esperar**: además de las 3 siguientes, se precarga también
  la pista anterior.
- **Cola de precargas de 3 → 5 huecos**: más temas de las listas visibles
  quedan listos antes de que los toques.
- El sello de frescura (`verifiedAtMs`) se estampa en el único punto donde se
  verifica de verdad (`AudioHttp.verify`), así cubre precarga, play y carreras.

## Android 1.0.38 (versionCode 39) — El corazón vuelve a la barra inferior

- Regresión del port de master: el botón de me gusta de la barra inferior
  llegó con `hidden min-[420px]:inline-flex`, así que en pantallas de celular
  (<420 px) no aparecía. Restaurado a visible siempre, como estaba en la rama.
- Nuevo guardián `tests/playerbar-heart.test.ts` para que no vuelva a pasar.

## Android 1.0.39 (versionCode 40) — Playlists que se refrescan solas

- **Bug reportado ("actualicé Your Episodes en Spotify y la app no se entera"):
  `useSpAllFast` cacheaba la primera carga a nivel de módulo y nunca
  revalidaba; el WebView de Android sobrevive a cierres, así que el snapshot
  podía durar días.** Ahora cada lista lleva sello de frescura: pasado el
  plazo (5 min) se REVALIDA en segundo plano al volver a la vista o con el
  tick minutal, conservando los datos en pantalla hasta que llega lo nuevo
  (nada de parpadeo). Aplica a playlists remotas y a Me gusta por igual.
- **Botón "Actualizar desde Spotify"** (icono de refresco, gira mientras carga)
  en la cabecera de acciones de playlist remota: un toque y llega lo nuevo al
  instante, sin esperar al plazo.
- Nuevas pruebas `tests/use-sp-fast.test.tsx` (patrón createRoot+act) que fijan
  el comportamiento: frescura sin refetch, revalidación por TTL conservando
  datos, invalidate y botón presente.

## Android 1.0.40 (versionCode 41) — "Tus episodios" de verdad

- **Bug: la colección "Tus episodios" abría pero salía vacía.** Causa: la
  vista de playlist solo acepta entradas `type="track"` y el backend solo
  parseaba canciones de la GraphQL, así que los episodios (typename Episode)
  se descartaban en silencio para siempre.
- Ahora la ruta sirve esa colección especial: meta sintetizada ("Tus
  episodios", de tu cuenta) e items leídos primero del REST oficial
  `/me/episodes` y, si la cuota REST bloquea, del GQL `libraryV3` filtrado a
  episodios. Cada episodio se adapta a pista: el *show* hace de artista y de
  álbum, con carátula y **duración conocida** → el buscador nativo (con el
  rechazo duro de duración de 1.0.36) empareja mucho mejor. Pruebas del
  mapper en ambas formas (REST y GQL) y guardianes de ruta.

## Android 1.0.41 (versionCode 42) — Descargas de lista en playlist, álbum y Me gusta

- Otra baja del port: el botón de descarga masiva desapareció de las tres
  vistas de lista. Restaurado en el encabezado de acciones:
  - **Playlist** (con nombre e imagen, organiza como colección en Descargas),
  - **Álbum** y **Me gusta** (este último deshabilitado hasta completar la
    carga, como antes).
- El componente `DownloadButton` y la cola nativa estaban intactos; solo faltaba el enchufe.
- Nuevo guardián `tests/download-button-views.test.ts` cubre las tres vistas.

## Android 1.0.42 (versionCode 43) — Reintentar todas las fallidas + auditoría

- **Botón "Reintentar todas (N)"** en Descargas cuando hay trabajos fallidos o
  cancelados en la cola: vuelve a encolarlos todos de una vez (el reintento
  individual de cada trabajo se conserva). Ámbar para distinguirlo del resto
  de acciones ("Cancelar cola", "Borrar todas").
- Restaurada la etiqueta accesible del botón eliminar de la tabla de
  Descargas ("Quitar de playlist (conservar archivo)" / "Eliminar archivo
  descargado"), otra mini-baja del port.
- **Auditoría de regresiones del port**: se barreron todas las vistas y
  componentes que difieren de la base de la rama (Sidebar, MusicApp, HomeView,
  SearchView, LibraryView, Karaoke, Jam, Equalizer, DedicateModal y views
  de listas) buscando controles presentes en la base y ausentes hoy. Sin otros
  hallazgos reales (solo un aria-label reescrito en DedicateModal, que sí
  sigue existiendo). Bajas acumuladas ya reparadas: Buzón, velocímetro/pitch,
  corazón de la barra, descarga de lista, episodios y ahora reintento masivo.

## Android 1.0.43 (versionCode 44) — Audio 8D + Mezclador DJ

- **Audio 8D (envolvente)**: nuevo procesador nativo PCM estéreo en el pipeline
  de Media3 (`Spatial8dAudioProcessor`): paneo circular igual-potencia + leve
  modulación de distancia. Interruptor + sliders de intensidad y de duración de
  la vuelta (2–30 s) en el panel de ecualización; persiste y se reactiva al
  arrancar. Bypass bit-transparente cuando está apagado (cambio en caliente sin
  cortes). Mejor con audífonos.
- **Mezclador DJ (transición en vivo)**: nueva vista propia (menú lateral y
  Biblioteca, acceso directo `onda://app/djmix`). Eliges las canciones de las
  barajas A y B —A toma por defecto la que esté sonando—, ajustas BPM
  (editable, sin fuente automática de Spotify), duración de la transición en
  barras (2/4/8/16/32 convertidas a segundos al BPM de A), punto de salida de
  A, punto de entrada de B, curvas de entrada/salida (Lineal, Suave, En S) y
  alineación de tempo opcional (limitada a ±15 %). El motor nativo usa la
  segunda baraja ya existente del fundido: precarga B en silencio, dispara el
  fundido en el punto exacto y promociona B como canción actual al terminar.
  Mientras mezcla, un botón permite saltar directo a B. Ondas ilustrativas
  (determinísticas por canción), porque las fuentes no exponen su PCM.

## Android 1.0.44 (versionCode 45) — Mezclador mejorado

- **Defaults automáticos**: la baraja A arranca con la canción que suena y la B
  con la siguiente de tu cola; se actualizan solas y un botón "Usar actual y
  siguiente" restablece tras una elección manual.
- **Acceso en la barra de audio**: el botón del Mezclador vive junto a
  velocidad/tono y ecualizador (panel grande de reproducción y barra de
  escritorio).
- **Más opciones estilo Mix de Spotify**: presets Auto/Fundido/Subida/Pegada
  (barras, curvas, filtro y alineación de tempo ya combinados), memoria de BPM
  por canción y nuevo **carril de EQ**: intercambio de agudos A↔B durante la
  transición (A enmudece su brillo mientras B se abre), con procesador de
  filtro nativo por baraja, línea ámbar en la vista previa e intensidad 0–100 %.

## Android 1.0.45 (versionCode 46) — 8D binaural real + editor sobre la onda

- **8D de verdad envolvente**: al paneo circular se suman (1) ITD/Haas —el oído
  contrario recibe la señal con microretardo de hasta 0.45 ms interpolado—,
  (2) filtro de lejanía que cierra agudos cuando el sonido pasa por detrás y
  (3) ambiente de habitación con reflexiones tempranas cruzadas y su propio
  deslizador "Ambiente" (junto a Intensidad y Vuelta). Bypass intacto apagado.
- **Mezclador sin barras ni deslizadores de tiempo**: la transición se edita
  arrastrando DIRECTO sobre la onda — borde izquierdo mueve el inicio del
  fundido, borde derecho la duración ("dura X.X s"), cuerpo mueve todo, y la
  fila de B fija dónde entra (con teclado accesible: flechas ±1/±5 s). Los
  presets ahora se miden en segundos (Auto 8s, Fundido 10s, Subida 20s,
  Pegada 5s).

## Android 1.0.75 (versionCode 76) — sesión recuperable, temporizador y Reverb

- La sesión Spotify `sp_dc` se conserva si una petición falla con 401 o por falta de red; ONDA intenta renovarla automáticamente y vuelve a probar al recuperar conexión, sin borrar el acceso guardado.
- El temporizador acepta minutos personalizados de 1 a 720. «Fin de la canción» ya no se interpreta como una hora vencida; se conserva y pausa al terminar el tema tanto en web como en Android.
- El motor Android intenta una resolución limpia adicional si Media3 falla antes de producir audio, incluyendo enlaces de audio caducados o errores transitorios.
- Nuevo Reverb independiente del 8D, con Sala, Hall, Plate, Iglesia y Estudio, control de intensidad y persistencia entre sesiones.

## Android 1.0.76 (versionCode 77) — crossfade más suave, DSP ligero y álbumes descargados

- El crossfade y los fundidos del mezclador actualizan el volumen cada 20 ms mientras están activos; el ciclo de servicio vuelve a 100 ms al terminar.
- El procesador de reverb usa retardos precalculados y búferes circulares sin operaciones de módulo en cada muestra, reduciendo trabajo cuando dos decks suenan a la vez.
- Descargas ahora tiene una pestaña Álbumes. Los álbumes descargados desde su página quedan agrupados ahí, sin duplicar archivos ni alterar las playlists existentes. Para organizar descargas antiguas, vuelve a tocar Descargar en la página del álbum.

## Android 1.0.77 (versionCode 78) — Reverb perceptible, audio resiliente y reproducción offline

- El Reverb ahora procesa PCM de 16 bits y float, aumenta la mezcla mojada a un nivel perceptible desde la intensidad inicial y mantiene limitación suave de picos.
- El reproductor reintenta una vez por streaming si un archivo descargado marcado como completo no se puede abrir, tanto en reproducción normal como durante el crossfade.
- La cola completa del deck entrante se prepara antes del fundido; el cambio de deck ya no inserta todos los elementos de la playlist mientras suena. Se amplió el margen de buffer para recuperarse de pequeñas interrupciones de red.
- Las actualizaciones del widget se deduplican y las portadas se decodifican/redimensionan una vez, reduciendo trabajo en el hilo principal durante cambios del reproductor.

## Android 1.0.78 (versionCode 79) — revisión previa de audio y versiones

- La build anterior cambió el nivel del Reverb y la gestión del foco durante el crossfade, pero las pruebas automatizadas no validaban cómo sonaba en los audífonos ni resolvían empates entre lanzamientos con igual título y artista. La corrección posterior sustituye el DSP y amplía el contexto de búsqueda.

## Android 1.0.79 (versionCode 80) — reverb difuso, álbum como contexto y crossfade peak-safe

- Se sustituye el eco corto y dominante por una reverberación Schroeder con cuatro retardos irregulares, difusión all-pass, cola amortiguada y mezcla wet/dry moderada. Se mantiene el bypass bit-exact cuando está apagado.
- El emparejador recibe el álbum de Spotify, lo incluye en la consulta/cache y lo compara con el álbum de YouTube Music; esto desempata grabaciones de BTS «Run» con título y artista iguales. Se invalida también el caché local de videoIds de la web.
- El crossfade y la mezcla DJ progresan con la posición real del deck saliente, no con el reloj de pared; así un rebuffer, una pausa por foco o una demora del hilo con pantalla apagada no adelanta el fade.
- Se normalizan las ganancias de ambos decks durante la superposición para limitar la suma de picos y reducir distorsión. La prueba de emulador anterior no llegó a arrancar; esta build aún necesita la comprobación auditiva en el teléfono.

## Android 1.0.80 (versionCode 81) — suavizado de crossfade y ajuste de reverb

- El gain de cada deck se procesa y suaviza por muestras en el hilo de audio, reduciendo la dependencia de los ticks del hilo principal al apagar la pantalla.
- Se eleva la mezcla wet de reverb con una curva perceptual y se normaliza con la señal seca; los presets mantienen retardos y colas diferentes. Pendiente de confirmar la audición real en el teléfono.

## Android 1.0.81 (versionCode 82) — presets de reverb distintos y PRE con limitador

- Los presets de reverb ganan más nivel wet y tiempos/colas más diferenciados entre Sala, Hall, Plate, Iglesia y Estudio.
- El PRE sale del efecto LoudnessEnhancer de Android y se aplica en PCM por deck con limitación suave de picos; la normalización se alinea a los +3 dB descritos en el control, para evitar que PRE alto degrade reproducción y crossfade.

## Android 1.0.82 (versionCode 83) — coincidencias seguras para títulos ambiguos

- El buscador nativo ya no acepta una coincidencia solo porque comparte el título: exige cobertura mínima del artista, igual que el buscador web. Evita que nombres comunes como «Inevitable» se resuelvan hacia otro artista.
- Se incrementa la versión del scorer para invalidar videoIds persistidos con la regla anterior.

## Versiones posteriores

Desde la 1.1, cada versión se describe en su Release de GitHub, con el texto del commit que la publicó. Este historial termina en la 1.0.82.
