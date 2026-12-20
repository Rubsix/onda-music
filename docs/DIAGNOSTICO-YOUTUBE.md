# Por qué YouTube restringe la reproducción

Diagnóstico del 19 de diciembre de 2026. Responde por qué ONDA muestra avisos de restricción y Sonora, el reproductor del usuario, no.

## Respuesta corta

El aviso «YouTube está bloqueando esta red» puede salir por dos causas:

1. **Falso bloqueo por edad.** ONDA confundía una canción con restricción de edad con un bloqueo de toda la red, y frenaba las precargas 15 minutos. Está demostrado y corregido en `neutron`.
2. **Bloqueo real por exceso de peticiones.** Según el historial del proyecto, el 18 de diciembre YouTube bloqueó la red del autor después de cientos de peticiones por hora, causadas por la precarga de las canciones visibles. Los commits `6c3a037` y `de382c0` ya la redujeron. Aquí no se reprodujo, porque exigiría provocar un bloqueo.

Sin los registros del teléfono donde aparece el aviso no se puede saber cuál de las dos ocurrió cada vez.

## El falso bloqueo

YouTube usa el mismo estado, `LOGIN_REQUIRED`, para dos cosas distintas:

| Motivo que envía | Qué significa | A qué afecta |
|---|---|---|
| «Confirma que no eres un bot» | Rechaza la red o el cliente | A todas las canciones |
| «Confirma tu edad» | Ese video tiene restricción | Solo a esa canción |

ONDA miraba el estado y no el motivo. En la prueba, un video con restricción de edad devolvió `LOGIN_REQUIRED` y la canción siguiente funcionó segundos después, desde la misma red.

Ahora ONDA lee el motivo, en español o en inglés. Si es por edad, avisa, salta a la siguiente canción y no frena nada.

## Por qué en Sonora no se nota

| | ONDA (Android) | Sonora (PC) |
|---|---|---|
| Restricción de edad | Anunciaba un bloqueo de la red | Falla solo esa canción |
| Último respaldo | Clientes rechazados y un servidor que también lo está | `yt-dlp`, que funcionó en la prueba |
| Búsqueda | Empareja cada canción de Spotify con un video | Normalmente ya conoce el video |
| Precarga | Cuatro siguientes y la anterior | Dos |

Sonora también recibe restricciones de edad: sus registros tienen 16 rechazos por un mismo video. No hay ninguno de «bot», pero el último registro es del 9 de noviembre.

## Qué clientes funcionan

Se pidió el principio, la mitad y el final de cada canción, siempre desde la red del usuario. Un 403 en la mitad significa que la canción se corta.

| Cliente | Quién lo usa | Resultado |
|---|---|---|
| `VISIONOS` 1.04 | ONDA Test (NewPipe 0.27.2) | Completa |
| `VISIONOS` 1.02, `RealityDevice14,1`, 25.6 | ONDA estable (NewPipe 0.26.5) | Completa |
| `VISIONOS` 1.02, `RealityDevice17,1`, 26.5 | Sonora, primera opción | 403 tras el principio en 5 de 6 canciones |
| `ANDROID_VR` 1.65.10 | Sonora, segunda opción | 403 tras el principio |
| `IOS` 21.26.4 | Sonora, tercera opción | Sin enlaces directos |
| `ANDROID` sin identidad | Respaldo de ONDA | Sin enlaces directos |
| `TVHTML5` | Respaldo de ONDA | «Confirma que no eres un bot» |
| `VISIONOS` sin `visitorData` | Nadie | «Confirma que no eres un bot» |

- **`visitorData` es imprescindible.** Sin esa identidad, YouTube rechazó todas las peticiones de `VISIONOS`.
- **No basta con probar el principio.** Los enlaces que se cortan también responden bien al primer fragmento.
- **Los resultados caducan.** YouTube cambia estas reglas sin avisar.

## Hallazgo en Sonora

Las tres opciones directas de Sonora fallan hoy en casi todas las canciones probadas. En el PC lo tapa `yt-dlp`; su versión de Android no lo tiene, así que ahí podría cortarse.

Con la misma versión 1.02, pero con el equipo y el sistema que declara el ONDA estable, las tres canciones probadas bajaron bien. El cambio sería en `resources/innertube-clients.json`. No se ha tocado Sonora (D-06 en [pendientes](PENDIENTES.md)).

## Sin comprobar

- La corrección en un teléfono. Las pruebas Java solo se ejecutan en GitHub Actions.
- El comportamiento desde la red del autor de ONDA y desde datos móviles.
- La causa de cada aviso que ya salió. Para saberla hacen falta los registros de diagnóstico de ese teléfono.
