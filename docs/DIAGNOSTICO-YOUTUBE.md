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

## Sin comprobar

- Las correcciones en un teléfono y desde la red del autor de ONDA.
- El servidor desplegado. Su IP es de un centro de datos y YouTube puede rechazarla aunque lleve identidad.
- Cuánto dura una identidad mala y con qué frecuencia exacta aparecen.
