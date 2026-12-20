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
