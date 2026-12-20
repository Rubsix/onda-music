# Compilar y probar ONDA en Android

## Requisitos

- Node.js 22+, npm y dependencias instaladas mediante `npm ci`.
- JDK 21 (`java -version`).
- Android Studio o SDK Android con `platforms;android-36`, `build-tools;36.0.0`, platform-tools y licencias aceptadas.
- `ANDROID_HOME` apuntando al SDK o `android/local.properties` con `sdk.dir=...`. Ese archivo, las claves y los APK no se suben a Git.
- Teléfono Android 7.0/API 24+ con WebView actualizado. La compatibilidad declarada por el SDK no garantiza funcionar con un WebView antiguo sin actualizar.

La app usa `app.onda.music` como application ID, SDK objetivo 36 y recursos locales en `dist-mobile`. **No pongas `server.url` en `capacitor.config.ts`**: convertiría la app en una web remota y perdería el arranque offline.

## Build local

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run android:sync
cd android
./gradlew --no-daemon testDebugUnitTest assembleDebug lintDebug
```

En Windows usa `gradlew.bat`. El resultado es:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run android:apk` hace build/sync móvil + `assembleDebug`; **no sustituye** el resto de las pruebas. `npm run android:open` abre el proyecto en Android Studio.

### Backend predeterminado

El APK usa `https://spotv3.vercel.app` por defecto. Si necesitas compilar contra otro backend público, puedes sobrescribirlo:

```bash
ONDA_BACKEND_URL=https://tu-servidor.vercel.app npm run android:sync
```

También se lee `ONDA_BACKEND_URL` de `.env`. En la primera ejecución tras esta actualización, un alias de Vercel anterior se migra al origen compilado. Por seguridad, al cambiar de origen se invalida la sesión Spotify vinculada al servidor anterior y tendrás que iniciar sesión de nuevo; las descargas y demás datos locales se conservan. Después, un host personalizado guardado en Ajustes se conserva. La URL debe ser un origen HTTPS, sin rutas, credenciales, query o fragmento. No uses `localhost`: sería el teléfono, no tu computadora ni Vercel.

## Build con GitHub Actions

El workflow `Android APK` instala Node/JDK/SDK, construye web y móvil, y ejecuta pruebas Java, Android lint y una prueba en emulador. Lo que deja depende del caso:

- **Un push a la rama principal con `[apk]` en el mensaje**: una Release con la app oficial y ONDA Test.
- **Un push a la rama principal con `[apk-test]`**: una Release solo con ONDA Test.
- **Una ejecución que falla**: los informes en el artefacto `Android-test-reports`, durante 3 días.
- **Cualquier otro push**: solo el resultado, sin APK para descargar.

Se ejecuta automáticamente al hacer push con cambios en las rutas indicadas por el workflow. No requiere secretos Spotify ni un backend publicado para compilar. Sin input manual, empaqueta `https://spotv3.vercel.app`; el input `backend_url` solo hace falta si quieres probar otro origen.

```bash
gh run list --workflow android.yml --branch TU-RAMA
gh run view ID-EJECUCION --log-failed
gh release download --pattern "*.apk"
```

Un push a otra rama **no publica nada en los teléfonos**. Desde 1.0.2 la firma debug se restaura por rama desde un artefacto privado o el secret ONDA_DEBUG_KEYSTORE_BASE64. Las copias de artefactos pueden caducar: guarda una copia y configura el secret para estabilidad a largo plazo. Lee [UPDATES.md](UPDATES.md) antes de sustituir 1.0/1.0.1; sus claves anteriores eran efímeras. La firma de producción requiere un proceso separado.

## Instalar

Descarga el APK de la Release en tu teléfono, ábrelo y permite instalar desde esa fuente. O bien:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Si Android responde `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, el APK anterior tiene otra firma. Exporta las descargas que quieras conservar antes de desinstalar. **Desinstalar elimina archivos, sesión, playlists locales y ajustes privados.**

La app queda conectada por defecto a `https://spotv3.vercel.app`; al actualizar desde una versión anterior migra un alias `*.vercel.app` guardado a ese origen. El chequeo de salud acepta el formato actual de producción (`ok` + `db`) y el formato móvil versionado. Un Preview de Vercel con protección de acceso tampoco sirve como backend público; no incluyas un token de bypass en la URL.

## Cómo funciona

### Música

`OndaPlaybackService` mantiene una sesión Media3, la cola, el índice y la posición fuera de React. Resuelve las canciones en un hilo de medios, usa archivos completados primero y trata YouTube/Piped como proveedores externos con posibles fallos. Se intenta Innertube por HTTP desde el dispositivo para no depender exclusivamente de una URL firmada para la IP de Vercel. No se descifran ni descargan medios DRM.

Audio focus/auriculares, play-pause/siguiente/anterior, temporizador y crossfade continúan sin el WebView activo. Tras recuperar el proceso, la cola se restaura **pausada**, sin iniciar música inesperadamente. El ecualizador se aplica a las sesiones de audio disponibles; las frecuencias reales se adaptan a las bandas ofrecidas por el teléfono.

### Descargas

Cada canción tiene un trabajo único y una generación; una tarea vieja cancelada no puede sobrescribir un reintento nuevo. El trabajador descarga a `.part`, valida MIME, cabecera de contenedor y longitud, sincroniza y renombra antes de marcarlo completado. Se conservan los bytes/formato recibidos, sin conversiones ficticias.

- Máximo 200 MB/canción y 1.000 registros; dos transferencias simultáneas.
- Hasta tres intentos de ejecución antes de un fallo final; el usuario puede reintentar.
- La opción de redes sin coste medido usa `UNMETERED`: **no significa exclusivamente Wi-Fi**. Una Wi-Fi marcada como medida no se usa y otra red no medida podría usarse. Aplica a trabajos nuevos.
- SQLite guarda el índice; los archivos son privados. Borrar datos/desinstalar los elimina.
- Exportar abre Storage Access Framework; el usuario elige el destino. No hay permisos `MANAGE_EXTERNAL_STORAGE` ni lectura general de música ajena.
- Cancelar/borrar no elimina canciones de Spotify. Exportar una copia no elimina el original.

Android decide cuándo ejecutar trabajos bajo ahorro de energía, red y cuotas de foreground services. No se ofrece ejecución perpetua tras **Forzar detención** ni garantía de que la interfaz web/PWA continúe descargando cerrada.

### Sesión y red

El acceso Spotify abre una Activity privada con un WebView **sin bridge**, limitado a sitios HTTPS de Spotify. El correo/código de Spotify es el método recomendado: algunos proveedores Google/Apple prohíben el login integrado. No se cambian esas restricciones ni se introduce un User-Agent para evadirlas. Las cookies/datos web de acceso temporales se limpian al completar/cancelar y al iniciar el bridge; la contraseña se introduce en el sitio oficial, no en React ni en el backend.

La sesión validada se cifra con una clave de Android Keystore y AES-GCM, sin backups y con el origen HTTPS como AAD. Otro backend no puede recuperar ese ciphertext; al salir se invalida también la clave, incluso si falla borrar el archivo. React solo conserva una copia en memoria; no se pasa por inputs de WorkManager ni se persiste en `localStorage`. El navegador web mantiene su mecanismo preexistente de sesión y no comparte esta garantía de Keystore.

El shell conserva `https://onda.local` y el APK envía las llamadas al backend con `CapacitorHttp` nativo sobre HTTPS, sin cargar páginas remotas en el WebView. Esto permite usar el backend principal aunque su despliegue web tenga un contrato de salud anterior y no configure CORS para Android. El proxy CORS de Next sigue limitado a los orígenes explícitos para clientes de navegador. Cambiar backend borra la sesión cliente antes de cambiar el origen; no reenviarla a otro servidor. Los enlaces externos se abren en el navegador, no en un WebView con acceso al bridge.

Letras cacheadas funcionan offline; la precarga ocurre con la interfaz activa y está limitada a 200 canciones. Las imágenes remotas no se descargan como parte del archivo de música. Jam requiere Redis para varias instancias/Vercel. En Android, el MediaSessionService mantiene al anfitrión y emite cada 2 segundos el estado nativo de pista, posición, pausa y cola mientras la app está oculta; así los invitados activos no dependen del WebView del anfitrión. El sondeo de cada invitado, el Jam web y la voz DJ Livi sí requieren una interfaz activa. Esto cubre segundo plano/pantalla apagada, no Forzar detención ni la terminación del servicio por Android.

## Prueba en un teléfono

Una compilación correcta **no equivale** a validar hardware, permisos, codecs o proveedores reales. Antes de distribuir, comprueba:

1. Instalación limpia sin URL predeterminada: aparece configuración del servidor; una URL HTTP/antigua/protegida se rechaza con un mensaje claro.
2. Configurar tu despliegue HTTPS, entrar como invitado/perfil y, si lo deseas, probar el acceso Spotify con correo/código y cerrar/cancelar su ventana. Nunca pongas credenciales en capturas/logs/issues.
3. Reproducir una canción y descargar otra: la descarga no interrumpe ni cambia la cola en reproducción.
4. Descargar playlist/álbum y verificar progreso; cancelar desde la app y desde la notificación; reintentar. Probar falta de red/espacio y una fuente que no devuelve audio.
5. Salir de la app/apagar la pantalla: la canción sigue, la notificación muestra metadatos y funcionan play-pause/siguiente/anterior. Verificar auriculares, Bluetooth y una llamada o pérdida de foco.
6. Modo avión: reproducir **Descargas** y cambiar de canción sin llamadas de audio remotas. Cerrar/reabrir sin sesión y entrar a descargas.
7. Borrar un archivo e intentar reproducirlo: se refleja la ausencia/fallo, no una descarga completada falsa. Eliminar/exportar con el selector de Android y verificar el formato real.
8. Consultar letras con red, volver a la misma canción sin red y comprobar la caché; comprobar una canción sin letras.
9. Temporizador con pantalla apagada; ecualizador/presets cuando el dispositivo lo soporte; crossfade entre archivos descargados, pausa y seek durante el fundido.
10. Aleatorio/inteligente/temático, repetir y reordenar sin reiniciar la canción; activar/desactivar autoplay y comprobar radio si el proveedor responde.
11. Botón Atrás: cerrar primero panel/diálogo; después navegación. Abrir enlace `onda://jam?code=...` y probar una sala entre dos dispositivos con Redis configurado. Con el teléfono anfitrión reproduciendo, mandarlo al fondo/apagar la pantalla: confirmar que los invitados siguen conectados y reciben pista, avance, pausa y cola; terminar Jam desde ONDA y verificar que cesan los latidos.
12. Reiniciar proceso/teléfono: cola recuperada pausada, descargas pendientes reconciliadas y sesión cifrada recuperada. Forzar detención exige reabrir.
13. Cambiar servidor: se solicita iniciar sesión de nuevo. Comprobar que permisos de notificaciones denegados no impiden acceder a la app y que el estado de descarga no se finge.

Los tests automatizados no realizan un inicio de sesión real, descarga de una canción comercial ni una prueba de reproducción en un teléfono. Se debe registrar ese resultado por separado.

## Corrección de audio · APK 1.0.1

La versión anterior solo intentaba URLs Innertube sin firma resuelta y luego enlaces de Vercel. Esto no basta si YouTube bloquea la IP del servidor o entrega `signatureCipher`. Android ahora usa NewPipe Extractor, hace la búsqueda/extracción desde el teléfono y prueba los bytes de cada enlace antes de entregarlo a Media3/WorkManager. Se conservan el formato y las restricciones del proveedor: no hay conversión ficticia ni DRM.

- Media3 ya no etiqueta todos los archivos como MP3: detecta el contenedor de la respuesta/archivo.
- Resolución, reproducción y descarga usan headers de transporte coherentes.
- Un `application/octet-stream` solo se acepta si la cabecera real de audio es válida.
- Un HTTP 206 solo se completa como descarga cuando su Content-Range abarca el archivo entero.
- Reintentar una generación fallida sustituye su trabajo viejo; no queda un registro “En cola” sin trabajador.
- En Ajustes → **Diagnóstico de reproducción y descargas**, se prueba la canción activa o un video público de muestra. Se muestra etapa/código/dispositivo, sin cookies, credenciales ni URLs firmadas. Un diagnóstico exitoso prueba acceso a bytes, no el altavoz ni una descarga completa.

La prueba del emulador usa audio WAV generado localmente: verifica transferencia/commit/Media3/segundo plano de verdad, pero no afirma descargar una canción comercial ni resolver todos los bloqueos de YouTube. Si persiste `AUDIO_PROVIDER_BLOCKED`/`AUDIO_HTTP_403`, prueba otra red y reporta el código, modelo y versión Android; no envíes tu sesión Spotify.

Para instalar el primer APK corregido puede ser necesario desinstalar el debug anterior porque la firma del build anterior era efímera. Esto elimina datos privados. Si quieres conservarlos, no desinstales sin antes exportar los archivos disponibles. No se cambió el application ID ni la versión del backend API.

## Latencia y precarga · APK 1.0.2

Se reutilizan las correspondencias a video y los enlaces verificados aún válidos; las solicitudes duplicadas se unen. Las filas visibles y las dos canciones siguientes se preparan de forma acotada. Al caducar/fallar un enlace se vuelve a resolver, y el reintento manual permite repetir la búsqueda. Las URLs firmadas no se guardan en disco. La precarga no reproduce ni guarda una canción completa; consume algo de red para preparar el enlace. El primer inicio frío puede seguir siendo lento si el proveedor/red lo es.

## Medir la espera real · 1.0.3

Reproduce una pista lenta y abre Diagnóstico en Ajustes. El informe separa búsqueda, resolución de la fuente y arranque hasta `isPlaying`. Para comparar, usa la misma canción/red antes y después; diferencia primera carga de enlace en caché. La ruta alternativa no reemplaza una fuente validada por una página de error ni deshabilita TLS.
