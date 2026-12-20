# Pendientes

Trabajo por hacer en ONDA. Cada elemento conserva su código (`P-01`) para citarlo en commits y en la [bitácora](BITACORA.md). Los hallazgos salen de leer el código el 19 de diciembre de 2026; salvo que se indique, no se han reproducido en un teléfono.

## Espera una decisión del usuario

| Código | Qué se necesita |
|---|---|
| D-02 | Si se pueden eliminar las dependencias y el código sin uso de P-07. |
| D-03 | Qué límites de peticiones se quieren en las rutas de P-03, para no frenar el uso normal. |
| D-04 | Si se instala JDK 21 y el SDK de Android en este PC. Sin ellos, Java solo se prueba en GitHub Actions. |
| D-05 | Cuándo publicar la corrección de la restricción de edad (`[apk-test]` o `[apk]`). Hasta entonces, los teléfonos siguen mostrando el falso aviso de bloqueo. |
| D-06 | Si se corrige Sonora, donde apareció otro fallo. Está descrito en el [diagnóstico](DIAGNOSTICO-YOUTUBE.md#hallazgo-en-sonora). |

## Prioridad alta

### P-01. Cerrar sesión en Android no borra la cookie del servidor

`MusicApp.tsx` llama a `/api/auth/logout` con `POST`, pero la ruta solo define `GET`. La respuesta esperable es un error 405, y el código lo ignora. La cookie `sp_dc` podría seguir en la app después de salir.

**Arreglo:** añadir `POST` con `hasSameOrigin`, compartir el borrado con `GET` y probar ambos.

### P-02. El servidor puede entregar enlaces de audio caducados

Android pide `/api/yt/audio` y `/api/yt/stream` con `fresh=1` y, en descargas, con `quality`. El servidor ignora los dos. Además guarda la respuesta 4 horas y permite servir una copia antigua hasta 24 horas más, cuando los enlaces duran unas 6.

**Arreglo:** saltar la caché con `fresh=1`, respetar `quality` y no servir una copia más allá de la vida del enlace.

### P-10. Los respaldos de audio de Android no funcionan

Si fallan las rutas de NewPipe, no queda ninguna que sirva. Comprobado el 19 de diciembre de 2026 desde una sola red:

- `NativeYoutube.audio` prueba `ANDROID`, que responde sin enlaces directos, y `TVHTML5`, que recibe «confirma que no eres un bot». Son dos peticiones perdidas por cada fallo.
- El servidor publicado respondió 502 en las dos canciones probadas: YouTube rechazó a sus siete clientes.

**Arreglo:** quitar `NativeYoutube.audio` o darle un cliente que funcione, y enviar `visitorData` desde el servidor. Lo segundo puede no bastar, porque su IP es de un centro de datos.

## Prioridad media

### P-11. Peticiones a YouTube que se pueden ahorrar

- Las búsquedas de `NativeYoutube` van sin `visitorData`.
- Con NewPipe 0.27.2, el extractor completo pide el audio con el mismo cliente que la ruta rápida. Si esta recibe un rechazo, el completo lo repite.
- ONDA precarga las cuatro canciones siguientes y la anterior; Sonora, solo dos.

Medir en un teléfono cuántas peticiones hace cada canción antes de cambiar nada.

### P-03. Rutas sin límite de peticiones

No usan `checkRateLimit`: `yt/search`, `spotify/*`, `auth/login`, `lyrics`, `lab/weather`, `music-sync`, `mail/audio`, `mail/preview` y `mail/voice-note`. Tampoco las lecturas de `jam` y `wrapped-party`. Depende de D-03.

### P-04. Falta comprobar el origen en Jam y Wrapped en grupo

Los `POST` de `jam` y `wrapped-party` no usan `hasSameOrigin`. Antes de añadirlo hay que confirmar que las peticiones del servicio nativo, que no salen del WebView, sigan funcionando.

### P-05. Listas de orígenes de la app distintas

`request-security.ts` acepta cinco orígenes y `cors.ts` solo `https://onda.local` más los configurados. Conviene una única lista.

### P-06. Clave débil en la caché de tokens de Spotify

`fetchWebPlayerToken` identifica cada sesión con los primeros 24 y los últimos 12 caracteres de `sp_dc`, y la caché no tiene tope. Es mejor usar un hash del valor completo y limitar las entradas.

## Prioridad baja

### P-07. Código y dependencias sin uso

- Ningún archivo importa `next-auth`, `@auth/drizzle-adapter`, `bcryptjs` ni `dotenv`.
- `src/lib/mobile-cors.ts` solo se usa en una prueba.
- Solo `drizzle.config.ts` apunta a `src/db/schema.ts`, y sus ocho tablas no coinciden con las tres en uso.

Depende de D-02.

### P-08. Documentación antigua

- `README.md` y `docs/ANDROID.md` mandan a descargar el artefacto `ONDA-Android-debug`, que el CI ya no genera. Ahora los APK están en Releases.
- A `.env.example` le faltan variables en uso, como `AUDD_API_TOKEN` y `ONDA_NATIVE_ORIGINS`.
- `docs/UPDATES.md` termina en la versión 1.0.82.

### P-09. Archivos demasiado grandes

Los seis mayores están en [ARCHITECTURE.md](ARCHITECTURE.md#puntos-delicados). Dividirlos por partes, con las pruebas en verde antes y después, y solo cuando una tarea ya los toque.

## Ideas para las rondas nocturnas

- Comprobar que TypeScript y Java puntúan igual los mismos videos.
- Añadir pruebas a las rutas de API que no tienen.
- Revisar con `ui-ux-pro-max` el contraste, el tamaño de los botones y la lectura con teclado.

## Resuelto

- **D-01 · Tarea principal** (19 de diciembre de 2026): averiguar por qué ONDA recibe la restricción de YouTube y Sonora no. Está en el [diagnóstico](DIAGNOSTICO-YOUTUBE.md).
- **Falso aviso de bloqueo por edad** (19 de diciembre de 2026): corregido en `neutron`. Falta publicarlo (D-05).
