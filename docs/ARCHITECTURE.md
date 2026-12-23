# Arquitectura de ONDA

Estado del código al 19 de diciembre de 2026 (commit `4caa8de`). Los métodos citados se explican en el [diccionario](DICCIONARIO.md).

## Vista general

Una sola interfaz de React se entrega de dos formas, y las dos usan el mismo servidor:

```text
          src/components + src/hooks + src/lib   (interfaz compartida)
                 │                          │
      Web: src/app (Next.js)      Android: mobile/ (Vite) dentro de Capacitor
                 │                          │
       reproductor web              reproductor nativo
       <audio> o iframe YouTube     OndaPlugin → OndaPlaybackService (Media3)
                 │                          │
                 └──────── /api/* ──────────┘
                    servidor Next.js (Vercel)
                             │
        Spotify · YouTube / Piped · LRCLIB · AudD · Postgres · Upstash
```

- **Spotify** da los metadatos: búsqueda, biblioteca, playlists, radio, créditos y letras.
- **YouTube** da el audio. Cada canción de Spotify se empareja con un video.
- **Android** resuelve el audio en el propio teléfono y usa el servidor como respaldo. El servidor por defecto es `https://spotv3.vercel.app`.

## Carpetas

| Ruta | Contenido |
|---|---|
| `src/app` | Páginas y las 27 rutas de API |
| `src/components` | Interfaz; `views/` son las pantallas y `lab/` el Laboratorio |
| `src/hooks` | Reproductores, Me gusta, playlists locales, gestos y botón Atrás |
| `src/lib` | Lógica: Spotify, YouTube, DJ Livi, Jam, historial, sincronización |
| `src/db` | Conexión a Postgres |
| `mobile/` | Entrada y configuración de Vite para el APK |
| `android/` | Proyecto nativo en Java, con Rubber Band compilado por NDK |
| `public/` | Service worker, iconos y enlaces de la app |
| `tests/` y `*.test.ts(x)` | Pruebas de Vitest |
| `.github/workflows/android.yml` | Comprobaciones, compilación y publicación |

## Tecnologías

Next.js 16, React 19, TypeScript 5.9 estricto, Tailwind 4, SWR y framer-motion. En Android, Capacitor 8, Media3, WorkManager, SQLite y NewPipeExtractor (Android 7.0 o superior, JDK 21). Postgres (Drizzle) y Upstash Redis son opcionales.

## Arranque

- **Web:** `src/app` monta `AppGate`, que decide entre inicio de sesión y `MusicApp`.
- **Android:** `mobile/main.tsx` inicia la URL del servidor, la sesión cifrada y la conectividad antes de montar la misma interfaz en `https://onda.local`.

`MusicApp` coordina la navegación, los diálogos globales y los procesos de fondo. La navegación es estado de React (tipo `View`), no rutas de Next.

## Reproducción

`PlayerApi` es el contrato común. `PlayerProvider` elige la implementación.

| | Web (`player.tsx`) | Android (`native-player.tsx`) |
|---|---|---|
| Quién manda | El hook: cola, avance y fundidos | `OndaPlaybackService`; el hook refleja su estado |
| Sonido | `<audio>` con un enlace directo o iframe de YouTube | Dos `ExoPlayer` de Media3 |
| Con la app cerrada | No sigue | Sigue, con notificación, widget y Android Auto |
| Al volver a abrir | Ofrece continuar la sesión | Restaura la cola en pausa |

### Cómo suena una canción en la web

1. `loadTrack` invalida la carga anterior con un número de turno.
2. `resolveVideo` busca el video en memoria, en `localStorage` o en `/api/yt/resolve`.
3. `ensureStream` pone a competir el servidor y varias instancias de Piped. Gana la primera que responde.
4. Sin enlace directo, suena el iframe. Si el navegador bloquea el inicio, se pide tocar Play.

### Cómo suena una canción en Android

1. `setQueue` pasa la cola al servicio y Media3 pide los datos al abrir cada canción.
2. `SongResolver` usa, por orden: el archivo descargado, la caché y las rutas de red. Las rutas empiezan escalonadas (`HedgedResolver`) y el servidor es la última.
3. `warmNext` prepara los enlaces de las cuatro siguientes y baja el principio de las dos primeras.
4. `RequestBudget` limita las peticiones (8 por minuto y 60 por hora). Si YouTube bloquea la red, el proveedor se pausa 15 minutos y la música sigue con lo guardado. Una canción con restricción de edad no cuenta como bloqueo: se salta. La identidad anónima de YouTube se guarda una hora y se cambia si sus enlaces se cortan. Más detalle en el [diagnóstico de YouTube](DIAGNOSTICO-YOUTUBE.md).

### Cola y contexto

`contextId` indica de dónde salió la cola y decide su comportamiento: qué pasa al final (`getQueueEndPolicy`), si cuenta para el historial (`isUntrackedPlaybackContext`) y si se oculta el título. Prefijos habituales: `search:`, `youtube-search:`, `videoradio:`, `artist:`, `wrapped:`, `smart:`, `radio:` y `lab:`.

Hay cinco modos de orden: normal, aleatorio, inteligente, completamente aleatorio y por temáticas. La cola llega ya ordenada al reproductor, y `resolveModeBase` evita mezclar sobre una cola ya mezclada.

### Efectos

Cada efecto es un `AudioProcessor` en Java: tono, 8D, reverberación, efectos creativos, ecualización, filtros y transiciones. La interfaz guarda la configuración en `src/lib` y la envía con las funciones `syncNative…`.

## Servidor

`src/proxy.ts` aplica CORS a la API. Nunca responde `*`: solo permite el origen de la app y los definidos por variable de entorno.

| Grupo | Rutas |
|---|---|
| Sesión | `auth/login`, `auth/callback`, `auth/logout` |
| Spotify | `spotify/[...path]` |
| Audio | `yt/resolve`, `yt/stream`, `yt/audio`, `yt/search`, `yt/radio` |
| DJ Livi | `dj`, `dj/tts` |
| Social | `jam`, `social` (chat entre amigos), `turn-playlist`, `wrapped-party`, `mail` y sus tres subrutas |
| Datos | `music-sync`, `lyrics`, `translate`, `recognize`, `wrapped/audio`, `lab/weather` |
| App | `mobile/update`, `mobile/apk`, `health` |

### Spotify

`spotui-engine.ts` usa las mismas interfaces del reproductor web: obtiene un token con la cookie `sp_dc` y consulta GraphQL con hashes persistidos. Si Spotify cambia un hash, prueba los anteriores. Estas interfaces no son públicas y pueden cambiar sin aviso. `spotify-writes.ts` crea y edita playlists.

### Dónde se guarda cada cosa

| Dato | Lugar |
|---|---|
| Sesión web | Cookies; en `localStorage`, solo datos sin credenciales |
| Sesión Android | Memoria y almacén cifrado con Android Keystore |
| Historial, gustos, playlists locales y ajustes | `localStorage`, separado por cuenta en los datos de escucha |
| Historial ampliado (hasta 50.000 escuchas) | IndexedDB |
| Copia en la nube, si el usuario la activa | Postgres: `onda_music_sync` |
| Buzón de canciones | Postgres: `song_mail`; sin base de datos, memoria |
| Playlists por turnos | Postgres: `onda_turn_playlists` |
| Jam | Redis (Upstash); sin Redis, memoria del proceso |
| Chat entre amigos | Redis (Upstash), claves `onda:social:*`; en el teléfono, la clave del perfil en `localStorage` (`onda.social.v1`) |
| Descargas Android | Archivos de la app e índice en SQLite |
| Sin conexión en la web | Caché del service worker |

Las tres tablas en uso se crean con `CREATE TABLE IF NOT EXISTS` desde el código. `src/db/schema.ts` define otras ocho que ninguna ruta usa.

## Funciones principales

- **DJ Livi:** `dj-nlu.ts` interpreta la petición con reglas, sin un modelo de lenguaje; la ruta `dj` arma la selección y `dj-tts.ts` la voz.
- **Jam:** escucha en grupo. El anfitrión publica su estado y los invitados lo siguen; en Android continúa desde el servicio nativo.
- **Buzón:** dedicatorias con código, fecha, pista y nota de voz.
- **Chat:** amigos por código o enlace, mensajes, canciones e invitaciones al Jam. Perfil anónimo propio, sin la sesión de Spotify. Se consulta por intervalos, sin notificaciones push.
- **Wrapped:** resúmenes anual y mensual calculados con el historial local.
- **Mezclador:** transiciones por pareja de canciones, sincronizadas al pulso en Android.
- **Laboratorio:** funciones de prueba, visibles en ONDA Test o en la web con `?lab=1`.
- **Canales:** el mismo código sirve a ONDA Test, la app oficial y la web de PC. `src/lib/channel.tsx` decide qué se ve en cada uno ([guía](CANALES.md)).

## Publicación

1. Un push que toque código ejecuta lint, tipos, pruebas, compilación web y compilación Android.
2. Solo `main` publica, y solo con `[apk]` o `[apk-test]` en el mensaje o al lanzar el flujo a mano.
3. La versión es el número de ejecución más 100, con nombre `1.1.N`.
4. La app consulta `/api/mobile/update`, descarga el APK y comprueba huella, paquete, versión y firma antes de instalarlo.

ONDA y ONDA Test (`app.onda.music.test`) son aplicaciones distintas y pueden convivir en el teléfono.

La web de PC sale de spotv3 `master`, que incorpora onda-music `main` con un merge. Por eso `[apk-test]` solo decide qué APK se publica: el código llega a la web en cuanto pasa a spotv3, salvo que use `OnlyOn` ([canales](CANALES.md)).

## Puntos delicados

- **Archivos muy grandes:** `player.tsx` (3.782 líneas), `WrappedStory.tsx` (3.393), `OndaPlaybackService.java` (2.897), `dj-nlu.ts` (2.759), `ui.tsx` (2.266) y `dj/route.ts` (2.215).
- **Lógica duplicada en TypeScript y Java:** puntuación de videos, curvas de mezcla, radio y fin de cola. Un cambio suele necesitar los dos lados.
- **Dependencia de terceros:** un cambio en YouTube o Spotify puede romper la app sin que cambie el código.
- **Memoria del servidor:** cada instancia de Vercel tiene la suya. Sin Redis, los límites de peticiones se cuentan por instancia.
