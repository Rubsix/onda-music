# ONDA · Web y Android

Aplicación de música con interfaz React compartida. La web y las APIs siguen en **Next.js**; la aplicación Android usa **Capacitor**, con la interfaz incluida en el APK y un motor de reproducción/descargas nativo.

Spotify aporta perfiles, biblioteca y metadatos. El audio se busca en fuentes equivalentes de YouTube/YouTube Music o Piped. **No se descargan archivos de Spotify ni se convierte audio con pérdida en FLAC.** La disponibilidad depende de la fuente, la región y sus restricciones. Descarga únicamente contenido que tengas derecho a guardar.

## Android

- **Media3**: reproducción fuera del WebView, cola autónoma, notificación multimedia, controles de bloqueo/Bluetooth, foco de audio y pausa al desconectar auriculares.
- **WorkManager + SQLite**: cola persistente de descargas, progreso, cancelación, reintentos limitados y recuperación de estado al reabrir. Hasta dos transferencias simultáneas.
- Descarga de canciones, playlists, álbumes, mixes y Me gusta **sin cambiar la canción que está sonando**.
- Reproducción de archivos privados sin internet ni sesión de Spotify; exportación con el selector de archivos de Android, sin permiso general de almacenamiento.
- Ecualizador nativo, temporizador de apagado y crossfade. El ecualizador depende del soporte del teléfono.
- Letras sincronizadas de Spotify cuando están disponibles; respaldo LRCLIB y caché local de letras ya consultadas.
- Backend HTTPS principal preconfigurado en `https://spotv3.vercel.app`; puede cambiarse en Ajustes o sobrescribirse al compilar, sin cargar la interfaz desde una página remota.
- Inicio de sesión Spotify en una ventana nativa aislada sin bridge (correo/código; Google/Apple pueden restringir WebViews); también puedes pegar una clave propia previamente obtenida. Las cookies temporales de acceso se limpian al terminar.
- Sesión Android cifrada mediante **AES-GCM / Android Keystore**, excluida de las copias de seguridad y vinculada al origen del servidor mediante AAD. Nunca se envía la sesión automáticamente a un servidor nuevo.

No hay un tope numérico artificial para las descargas guardadas en Android ni en el navegador: el límite práctico es el espacio disponible en el dispositivo o en el almacenamiento del navegador. Se mantiene un máximo de **200 MB por canción** para proteger la transferencia; en la web hay que dejar la app abierta mientras descarga. Una descarga solo se declara completada después de verificar tamaño, tipo y cabecera del archivo.

### Obtener un APK de prueba

El workflow [Android APK](.github/workflows/android.yml) se ejecuta con los pushes que modifican código o configuración. Ejecuta lint, TypeScript, pruebas, builds web/móvil y `testDebugUnitTest assembleDebug lintDebug` de Android.

En GitHub → **Releases**, descarga el APK de la versión más reciente e instálalo en un teléfono Android 7.0+ con Android System WebView actualizado. Las versiones «solo pruebas» traen **ONDA Test**, que se instala junto a la app normal. Solo se publican las versiones marcadas con `[apk]` o `[apk-test]` en la rama principal; las demás ejecuciones compilan y prueban sin dejar un APK para descargar. No es una publicación en Google Play.

Los APK creados desde esta rama y desde `master` usan `https://spotv3.vercel.app` por defecto, ahora que la API principal permite el origen nativo de Capacitor. Para probar otro backend, usa `ONDA_BACKEND_URL` en tu build local, el input manual del workflow o cambia el origen en Ajustes. El push a una rama con este workflow activa la build automáticamente.

Para compilar localmente: [guía de Android](docs/ANDROID.md). Para que un cambio solo aparezca en ONDA Test, la app oficial o la web: [canales](docs/CANALES.md). Para saber cuándo hace falta otro APK y cómo conservar datos: [guía de actualizaciones](docs/UPDATES.md).

## Backend Vercel y Android

El APK apunta de fábrica a `https://spotv3.vercel.app`, el dominio principal. Para conectar otro despliegue, establece `ONDA_BACKEND_URL` al compilar o cambia el origen en Ajustes; debe ser un origen HTTPS público, sin `/api`, credenciales ni parámetros.

El chequeo admite el estado que entrega actualmente producción (`{"ok":true,"db":"ok"}` o `db:"disabled"`) y el estado móvil versionado (`app:"onda"`, `mobileApiVersion:1`). La app mantiene su shell React dentro del APK y usa `CapacitorHttp` nativo para las solicitudes HTTPS, por lo que no necesita cargar la web como `server.url` ni depender de CORS del WebView. El proxy CORS de Next sigue restringiendo las solicitudes de navegador por origen; nunca uses `*` ni expongas cookies.

Para servir otro backend desde Vercel, usa Node.js **22 o posterior** y conserva las rutas que consume Android. Un Preview protegido por login no sirve como backend público del teléfono: desactiva esa protección para el host que uses o elige un dominio HTTPS accesible. No pongas secretos ni tokens de bypass en la URL.

Entra como invitado, con perfil público o mediante el método de sesión Spotify que ya ofrece la aplicación. No publiques ni compartas tu clave `sp_dc`: equivale a una credencial de acceso. Usa solo un backend que controles o en el que confíes.

### Jam en Vercel

Para sesiones compartidas entre varias instancias configura, solo en el servidor:

```dotenv
UPSTASH_REDIS_REST_URL=https://TU-REDIS.upstash.io
UPSTASH_REDIS_REST_TOKEN=TU-TOKEN
```

Sin Redis, Jam funciona en memoria en desarrollo de un solo proceso; en Vercel devuelve un error de configuración explícito, en lugar de crear salas que otros dispositivos no pueden encontrar. No hace falta Redis para el resto de la app. En Android, cuando la interfaz se oculta, el servicio nativo Media3 mantiene el heartbeat del anfitrión y el sondeo/sincronización de los invitados, sin depender de los temporizadores del WebView; los códigos de invitado se conservan para reconectar tras una suspensión. El anfitrión debe terminar Jam explícitamente para cerrar la sala. El Jam web sigue requiriendo la interfaz activa; no se garantiza reproducción tras Forzar detención ni si Android mata el servicio.

Las invitaciones Android usan enlaces HTTPS `https://spotv3.vercel.app/?jam={código}` y un filtro Android App Links restringido a la ruta raíz; el esquema antiguo `onda://jam` sigue admitido. Para que Android verifique y abra los enlaces HTTPS por defecto, `/.well-known/assetlinks.json` debe estar publicado en ese dominio. El archivo del repositorio está preparado con la huella de la firma debug persistente de CI; cualquier firma de producción debe añadir su propia huella. El APK puede incluir el filtro antes de publicar ese archivo, pero la asociación no quedará verificada hasta entonces.

## Funciones portadas de la web (octubre 2026)

Port aditivo desde `master` sin quitar ninguna función de la app:

- 💌 Buzón mejorado: historial privado «Mis dedicatorias» con QR/WhatsApp, revocación, notas de voz y letra animada.
- 🏠 Experiencias de descubrimiento en Inicio (duelo a ciegas incluido) e historial de escucha con calendario, rachas y resúmenes.
- 🔔 Novedades de artistas: vista con filtros por tipo, antigüedad y leído, más insignia de pendientes en la barra lateral.
- 📊 Estadísticas musicales y portadas animadas; lectura de lanzamientos no vistos por artista.
- ☁️ Historial ONDA y colas guardadas con sincronización en la nube opcional (Postgres `DATABASE_URL`, opt-in por cuenta).
- 🎙️ Reconocimiento de canciones por audio (micrófono + AudD, opcional con `AUDD_API_TOKEN`).
- 🎁 Regalos mejorados: mini-mixtapes (varias canciones), regalos temáticos programados con fecha y animaciones nuevas.
- 🎵 Playlists colaborativas por turnos (TurnPlaylist), radar de gustos y experiencias ONNDA de recomendación por parte sonora/modo.
- 📌 Momentos guardados desde el reproductor.

## Desarrollo y pruebas

```bash
npm ci
cp .env.example .env
npm run dev -- --hostname 0.0.0.0

npm run lint
npm run typecheck
npm test
npm run build
npm run android:sync
```

`npm run mobile:dev` sirve la interfaz compartida en el puerto 5173 y redirige `/api` al backend local. **Ese preview en el navegador no prueba Media3, WorkManager ni Keystore**: son componentes del APK.

Las pruebas automatizadas cubren validación del backend, sesiones, letras, descarga web, rangos HTTP del service worker y almacenamiento/seguridad de Jam. Las pruebas Java cubren URLs, búsqueda/selección de formatos, transferencia real de bytes, cancelación y rechazo de respuestas parciales/HTML. CI también ejecuta una prueba Android en emulador: guardar un WAV de prueba, reproducirlo con Media3 y ocultar la interfaz. Esto no garantiza que YouTube permita acceso en todas las redes. Consulta la [lista de pruebas en teléfono](docs/ANDROID.md#prueba-en-un-teléfono) antes de distribuir.

## Alcance y límites

- Las fuentes externas pueden bloquear una canción o dejar de responder. La app muestra un fallo/reintento, no simula una descarga exitosa ni promete calidad lossless.
- Android usa NewPipe Extractor y verifica cabeceras/bytes desde la IP del teléfono antes de recurrir al servidor/Piped: una URL firmada para la IP de Vercel puede no funcionar en el dispositivo. Las firmas públicas del player se resuelven con el extractor; no se evita DRM ni se permite acceso a contenido de pago/restringido.
- Las letras se guardan al consultarlas o mientras la cola se prepara con la interfaz activa. No todas las canciones tienen letras, y no se generan letras inventadas. Portadas no almacenadas pueden mostrarse con un marcador sin internet.
- Música, cola, apagado y crossfade pertenecen al servicio nativo. Las **cuñas de voz de DJ Livi** siguen siendo audio del WebView y requieren la app activa. No se promete voz en segundo plano.
- Las políticas de batería, cuotas de servicios en primer plano y la orden **Forzar detención** del sistema pueden interrumpir música/descargas. WorkManager recupera los trabajos pendientes cuando Android lo permite; después de forzar detención hay que volver a abrir la app.
- El APK debug sirve para pruebas. Antes de producción: firma estable, revisión de permisos/proveedores/licencias y pruebas en dispositivos reales. A partir de 1.0.2, CI restaura una firma debug persistente de la misma rama (artefacto privado/secret). La primera transición desde 1.0/1.0.1 puede requerir desinstalar y perder datos porque su firma era efímera. Consulta [actualizaciones y firma](docs/UPDATES.md) antes de hacerlo.

## Arquitectura

| Ruta | Función |
| --- | --- |
| `src/app` | Web Next.js y APIs del backend |
| `mobile` | Shell Vite/React incluido localmente en el APK |
| `src/hooks/player.tsx` | Reproductor web y selección por plataforma |
| `src/hooks/native-player.tsx` | Adaptador React del reproductor Android |
| `src/lib/native.ts` | Contrato tipado del bridge Capacitor |
| `android/app/src/main/java/app/onda/music` | Media3, resolución HTTP nativa, WorkManager, SQLite, exportación y Keystore |
| `src/lib/downloads.ts` / `offline.ts` | Cola compartida y biblioteca offline |
| `src/lib/jam-*` | Salas con almacenamiento compartido y actualizaciones transaccionales |
| `.github/workflows/android.yml` | Compilación, pruebas y publicación del APK en Releases |

## Licencias y atribución

El APK Android enlaza NewPipe Extractor (GPL-3.0-or-later). El motor Spotify preexistente declara un port de **Spotui** (GPL-3.0). Se conservan sus referencias y se incluyen los textos de licencias en el APK. Consulta [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) antes de redistribuir; ofrece a los destinatarios el código fuente correspondiente y las instrucciones de compilación conforme a las licencias aplicables. ONDA no es una aplicación oficial ni está afiliada a Spotify o YouTube.
