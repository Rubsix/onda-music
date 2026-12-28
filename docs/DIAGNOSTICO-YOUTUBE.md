# Por qué YouTube restringe la reproducción

Diagnóstico del 19 y 20 de diciembre de 2026. Responde por qué ONDA tiene problemas con YouTube que en Sonora, el reproductor del usuario, no se notan.

## Respuesta corta

Hay tres causas posibles. Las dos primeras están demostradas y corregidas en `neutron`:

1. **Identidades que cortan el audio.** YouTube da a cada app una identidad anónima, y con algunas entrega enlaces que se cortan. ONDA guardaba la suya una hora, así que una mala dejaba sin sonar todas las canciones nuevas de esa hora.
2. **Falso bloqueo por edad.** ONDA confundía una canción con restricción de edad con un bloqueo de toda la red, y frenaba las precargas 15 minutos.
3. **Bloqueo real por exceso de peticiones.** Según el historial del proyecto, el 18 de diciembre YouTube bloqueó la red del autor tras cientos de peticiones por hora. Los commits `6c3a037` y `de382c0` ya las redujeron. Aquí no se reprodujo, porque exigiría provocar un bloqueo.

Sin los registros del teléfono no se puede saber cuál ocurrió cada vez.

## Identidades que cortan el audio

Antes de pedir una canción, la app obtiene una identidad anónima (`visitorData`). Sin ella, YouTube respondió «confirma que no eres un bot» en todas las pruebas de `VISIONOS`.

Se probaron 15 identidades nuevas, 5 por cada configuración y en orden alternado, con dos canciones cada una:

| Configuración de `VISIONOS` | La usa | Identidades que cortan |
|---|---|---|
| 1.02, `RealityDevice17,1`, 26.5 | Sonora y el servidor de ONDA | 0 de 5 |
| 1.04, `RealityDevice17,1`, 26.6 | ONDA Test | 2 de 5 |
| 1.02, `RealityDevice14,1`, 25.6 | ONDA estable | 1 de 5 |

- **Depende de la identidad, no de la canción.** Las dos canciones se comportaron igual en las 15 identidades.
- **No parece depender de la versión.** Son pocas pruebas para comparar configuraciones, y la primera, que aquí salió limpia, había fallado en 5 de 6 canciones unas horas antes con otra identidad.
- **El principio engaña.** Un enlace cortado responde bien al primer byte y da 403 en el resto y al pedir el archivo completo.

**Corrección:** ONDA comprueba cada identidad nueva una vez, pidiendo el último byte. Si corta, la cambia, hasta tres por intento y con un tope de 4 cambios por minuto y 20 por hora. También la suelta si el reproductor recibe un 403. El servidor hace algo parecido, con un solo cambio por petición.

## El falso bloqueo

YouTube usa el mismo estado, `LOGIN_REQUIRED`, para dos cosas distintas:

| Motivo que envía | Qué significa | A qué afecta |
|---|---|---|
| «Confirma que no eres un bot» | Rechaza la red, el cliente o la identidad | A todas las canciones |
| «Confirma tu edad» | Ese video tiene restricción | Solo a esa canción |

ONDA miraba el estado y no el motivo. Ahora lo lee, en español o en inglés. Si es por edad, avisa, salta a la siguiente canción y no frena nada.

## Por qué en Sonora no se nota

| | ONDA (Android) | Sonora (PC) |
|---|---|---|
| Enlace cortado | Repetía con la misma identidad | Prueba otro cliente y, al final, `yt-dlp` |
| Restricción de edad | Anunciaba un bloqueo de la red | Falla solo esa canción |
| Búsqueda | Empareja cada canción de Spotify con un video | Normalmente ya conoce el video |
| Precarga | Cuatro siguientes y la anterior | Dos |

Sonora también recibe restricciones de edad: sus registros tienen 16 rechazos por un mismo video. No hay ninguno de «bot», pero el último registro es del 9 de noviembre.

## Respaldos que no funcionaron

Probados desde una sola red:

| Cliente | Dónde | Resultado |
|---|---|---|
| `ANDROID` sin identidad | Respaldo de ONDA | Sin enlaces directos |
| `TVHTML5` | Respaldo de ONDA | «Confirma que no eres un bot» |
| `ANDROID_VR` 1.65.10 | Sonora, segunda opción | 403 tras el principio. No se probó con varias identidades |
| `IOS` 21.26.4 | Sonora, tercera opción | Sin enlaces directos |

## Hallazgo en Sonora

El 19 de diciembre se anotó aquí que la configuración de Sonora estaba rota. **Era un error:** aquella prueba usó una sola identidad, y era de las malas. Queda una pregunta para su autor: si Sonora cambia de identidad cuando un enlace se corta. No se ha tocado Sonora (D-06 en [pendientes](PENDIENTES.md)).

## Pruebas del 28 de diciembre

### 1. El servidor desplegado: la IP de Vercel está marcada

En Vercel no se puede ejecutar `yt-dlp` (no hay acceso por terminal ni Python). En su lugar se pidió audio a la propia ruta `/api/yt/audio?fresh=1` de `spotv3.vercel.app`, que sale desde la IP del servidor (AWS, `54.204.x`) con los clientes de ONDA:

| Video | Resultado |
|---|---|
| `dQw4w9WgXcQ` | Enlace de audio |
| `kJQP7kiw5Fk` | `no_audio`: «Sign in to confirm you're not a bot» en `tv`, `tvd`, `vis`, `android`, `rem` y `web`; `emb` dice «This video is unavailable» |
| `JGwWNGJdvx8` | Igual que el anterior |

**Conclusión:** YouTube rechaza la IP del servidor para casi todas las canciones. En Android no afecta mucho, porque el teléfono resuelve el audio por su cuenta y el servidor es solo un respaldo. Sí afecta a la web y a ese respaldo.

**Cookies (aprobadas por el usuario el 28-dic):**

- **Cómo funciona:** `src/lib/youtube-cookies.ts` lee la variable `YOUTUBE_COOKIES`, en formato cookies.txt, JSON (Cookie-Editor) o como cabecera Cookie, y firma cada petición con `SAPISIDHASH`. Si la vía normal falla, `/api/yt/audio` repite con sesión usando `tv`, `web`, `rem`, `emb` y `tvd` (VISIONOS no acepta sesión). La sesión nunca va en registros ni respuestas; el diagnóstico solo dice «configurada» o «sin YOUTUBE_COOKIES».
- **Estado:**
  - Desplegado en spotv3 `9fc16a6`; la ruta en producción responde «sin YOUTUBE_COOKIES».
  - Falta que el usuario cree la cuenta, exporte las cookies y las guarde en Vercel. Claude no puede crear cuentas de Google ni entrar en Vercel.
  - El usuario configuró la variable el 28-dic. Resultado con `kJQP7kiw5Fk` y `JGwWNGJdvx8` (los dos iguales):

| Cliente con sesión | Respuesta |
|---|---|
| `web` | OK, ya sin «bot», pero sin formatos de audio (solo SABR) |
| `rem` | OK, ya sin «bot», con enlaces cifrados; el descifrado falla con `signame not-found` |
| `tv`, `tvd` | «The page needs to be reloaded», también con identidad de visitante |
| `emb` | «This video is unavailable» |

  - **Conclusión:** la sesión quita el bloqueo por bot, pero todavía no llega audio. Lo que falta es actualizar `extractSigFn` en `sigdecipher.ts`, porque sus patrones no reconocen el reproductor actual de YouTube. Con eso, `rem` con sesión debería servir.
  - Para descifrar `rem`, la ruta usa ahora el reproductor que leyó `playerSts()` (`lastPlayerJsUrl`), porque la respuesta de WEB_REMIX no lo trae.

**Prueba del descifrador nuevo (28-dic, desde la red de casa):**

- **Cómo:** se usó `youtubei.js` 18.3.0, que analiza el reproductor con un parser de JavaScript (`meriyah`) en lugar de patrones. Como evaluador, `new Function`. Se descifraron los enlaces de `WEB_REMIX` (itag 140) de tres canciones.

| Video | Primer byte | Último byte |
|---|---|---|
| `kJQP7kiw5Fk` | 206 | **403** |
| `JGwWNGJdvx8` | 206 | **403** |
| `dQw4w9WgXcQ` | 206 | 206 |

- **El descifrado funciona.** El problema es otro: YouTube corta el audio de ese cliente después del principio cuando el enlace no lleva un token PO (`pot`). Es el mismo síntoma de las «identidades que cortan». Con el descifrador nuevo, el servidor entregaría canciones que se detienen a los pocos segundos.
- **También es lento:** analizar el reproductor tarda entre 27 y 35 s. En Vercel eso se repetiría en cada arranque en frío.
- **Decisión:** no se desplegó. Para que `rem` sirva hace falta además generar tokens PO para la descarga (BotGuard). La fase 2 de la ruta lo intentó antes y quedó desactivada.

### 2. Prueba de estrés desde la red de casa: no hubo bloqueo

- **Cómo:** se pidieron 50 canciones distintas con `yt-dlp --simulate`, una cada 7,5 s, que es el ritmo de `SongResolver.backgroundBudget` (8 por minuto). Se usó el PC del usuario, con `yt-dlp` 2026.12.12.
- **Resultado:** las 50 dieron formatos de audio, sin ningún «confirma que no eres un bot». Cada una tardó entre 0,9 y 3,3 s.
- **Conclusión:** a ese ritmo, 50 seguidas no bastan para bloquear la red. El bloqueo del 18 de diciembre llegó con cientos de peticiones por hora, sin tope. La causa 3 sigue siendo posible solo si algo se salta el `RequestBudget`.
- **Límite de la prueba:** `yt-dlp` hace algunas peticiones por canción, no exactamente las de ONDA.

### 3. Qué clientes dan audio hoy (desde la red de casa)

La petición es la misma de `NativeYoutube.java`, con tres videos:

| Cliente | Sin identidad | Con identidad y `signatureTimestamp` |
|---|---|---|
| `ANDROID` | OK, pero los formatos llegan sin enlace | Igual |
| `TVHTML5` | «Confirma que no eres un bot» | OK, pero sin enlace |
| `MWEB` | «Es necesario volver a cargar la página» | OK, pero sin enlace |
| `WEB_EMBEDDED_PLAYER` | «Este vídeo no está disponible» | Igual |
| `VISIONOS` | 1 de 3 con enlace | **3 de 3 con enlaces directos**, primer byte 206 |

**Arreglo aplicado:**

- El respaldo `NativeYoutube.audio` ya no usa `ANDROID` ni `TVHTML5`. Ahora pide con `VISIONOS` y la identidad guardada en `ExtractorDownloader.audioIdentity()`. Así cada respaldo hace una petición en vez de dos inútiles.
- La ruta `/api/yt/audio` y `mail-audio.ts` dejaron de pedir con `android`.

### Bloqueo en el wifi de una casa (28-dic)

**Qué pasó:**

- El usuario vio el aviso de red bloqueada en el wifi de la casa de un familiar.
- El registro del teléfono (`adb logcat -s OndaAudio`) solo guardaba la última hora, así que no quedó rastro del momento.
- **Posibles causas:** una dirección compartida por la compañía de internet (CGNAT), muchas peticiones desde esa casa, o un aviso falso. Bastaba una sola respuesta de «bot», o sin motivo, para frenar las precargas 15 minutos.

**Arreglo:** el usuario quiere que suene la canción que eligió, no otra guardada.

- Ante el primer rechazo, `SongResolver.resolveUncached` suelta las identidades y repite la misma canción con una nueva, dentro del tope `identityChanges`. Solo si vuelve a fallar se da la red por bloqueada.
- La espera tras un bloqueo pasa de 15 a 3 minutos (`BLOCKED_BACKOFF_MS`).
- **Límite:** si YouTube bloquea de verdad esa red, la canción no se puede sacar de YouTube en ese momento, salvo que esté descargada.

## Sin comprobar

- Las correcciones en un teléfono y desde la red del autor de ONDA.
- El servidor desplegado. Su IP es de un centro de datos y YouTube puede rechazarla aunque lleve identidad.
- Cuánto dura una identidad mala y con qué frecuencia exacta aparecen.
