# ONDA: guía para Claude

ONDA es una app de música: una web en Next.js y una app Android (Capacitor con un motor de audio nativo en Java). Los metadatos salen de Spotify y el audio de YouTube.

Responde siempre en español, con tildes y signos correctos.

## Antes de trabajar

1. Lee [docs/PENDIENTES.md](docs/PENDIENTES.md): qué falta y qué espera una decisión.
2. Lee la última entrada de [docs/BITACORA.md](docs/BITACORA.md): dónde quedó el trabajo.
3. Si vas a tocar código, busca el módulo en [docs/DICCIONARIO.md](docs/DICCIONARIO.md) y su contexto en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Documento | Para qué sirve |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Cómo está armado el proyecto y por qué |
| [docs/DICCIONARIO.md](docs/DICCIONARIO.md) | Métodos importantes, por tema |
| [docs/PENDIENTES.md](docs/PENDIENTES.md) | Trabajo por hacer, hallazgos y decisiones del usuario |
| [docs/BITACORA.md](docs/BITACORA.md) | Qué se hizo, cuándo y cómo se comprobó |
| [docs/MODO-NOCTURNO.md](docs/MODO-NOCTURNO.md) | Cómo trabajar de corrido sin el usuario |
| [docs/DIAGNOSTICO-YOUTUBE.md](docs/DIAGNOSTICO-YOUTUBE.md) | Por qué YouTube rechaza peticiones y qué clientes funcionan |
| [docs/ANDROID.md](docs/ANDROID.md) | Compilar, instalar y probar el APK |
| [docs/UPDATES.md](docs/UPDATES.md) | Historial de versiones y actualización automática |
| [docs/CANALES.md](docs/CANALES.md) | Cómo limitar un cambio a ONDA Test, la app oficial o la web (PC) |

## Comandos

```bash
npm ci                  # dependencias (Node 22 o superior)
npm run dev             # web en desarrollo
npm run mobile:dev      # interfaz del APK en el navegador
npm run lint
npm run typecheck
npm test                # vitest run
npx vitest run tests/jam.test.ts   # una sola prueba
npm run build
npm run android:sync    # compila mobile/ y lo copia a android/
```

Las pruebas Java y el APK necesitan JDK 21 y el SDK de Android. En el PC del usuario están en `C:\Program Files\Java\jdk-21` y `D:\Android\sdk`, pero el `java` del PATH es la versión 8: define `JAVA_HOME` y `ANDROID_HOME` antes de usar Gradle. Si algo solo se probó en GitHub Actions, dilo así.

## Git y publicación

- Se trabaja en la rama `neutron`. Cada bloque de trabajo terminado lleva commit y push a `origin/neutron`; el usuario ya lo autorizó.
- No hagas push a `main`, merge ni `push --force` sin que el usuario lo pida.
- Mensajes de commit en español y escritos para quien usa la app: el CI los convierte en las notas de la versión.
- **`[apk]` y `[apk-test]` en un commit de `main` publican una versión en los teléfonos.** `[apk]` llega a la app oficial y a ONDA Test; `[apk-test]`, solo a ONDA Test. No los uses sin visto bueno. En otras ramas no publican, pero podrían hacerlo si ese commit termina siendo la punta de `main`.
- **Regla del usuario (21-dic-2026):** cada cambio terminado y probado se publica en ONDA Test: pasa a `main` con `[apk-test]` en el último commit, sin preguntar. `[apk]` (app oficial) solo cuando el usuario lo diga; entonces se pasa a la app oficial lo que ya está en ONDA Test. La web (spotv3) se decidirá más adelante: no la toques.
- El mensaje del commit con `[apk-test]` son las notas de la versión: resume para quien usa la app todo lo que entra en ella.
- Un push que toque `src/`, `mobile/`, `public/`, `android/`, `tests/` o la configuración lanza el CI completo (hasta 35 minutos). Uno que solo toque `docs/`, `scripts/` o este archivo no lo lanza.
- Nunca subas `.env`, cookies, tokens, `*.jks` ni `*.keystore`.

## Reglas del código

- **Hay dos reproductores con un mismo contrato.** Si cambias `PlayerApi` ([src/hooks/player-context.ts](src/hooks/player-context.ts)), actualiza el web ([player.tsx](src/hooks/player.tsx)) y el nativo ([native-player.tsx](src/hooks/native-player.tsx)).
- En pantallas usa `usePlayerControls()`. `usePlayer()` vuelve a renderizar cada segundo y `usePlayerClock()` es solo para barras y letras.
- Para llamar al servidor usa `apiFetch()`, nunca `fetch("/api/…")`: en Android la interfaz no vive en el mismo origen.
- Todo resultado asíncrono que toque la cola comprueba antes que sigue vigente (`capturePlaybackCursor` / `isPlaybackCursorCurrent`, o `queueRevision` en Java).
- Un método nuevo del plugin se declara en [src/lib/native.ts](src/lib/native.ts) y se implementa en `OndaPlugin.java`.
- En Android, cuida las peticiones a YouTube: `RequestBudget` existe porque YouTube bloquea la red del usuario. No añadas precargas sin pasar por él.
- La sesión de Spotify (`sp_dc`) equivale a una contraseña: no va a registros, errores, `localStorage` ni documentos.
- Las funciones en prueba entran por el Laboratorio (`src/lib/lab`, `src/components/lab`).
- **Un cambio de interfaz llega a todos los canales** (ONDA Test, app oficial y web de PC), porque `main` se incorpora entero en spotv3. Si debe verse solo en uno, usa `<OnlyOn>` o `useChannel()` de [src/lib/channel.tsx](src/lib/channel.tsx) ([guía](docs/CANALES.md)). Un commit «(solo ONDA Test)» sin ellos genera un aviso en CI.
- Los textos de la interfaz van en español.

## Cómo comprobar un cambio

Ejecuta lo que corresponda y cuenta el resultado real, con la salida si falla.

| Cambio | Comprobación |
|---|---|
| Lógica en `src/lib` | Su prueba y `npm run typecheck` |
| Interfaz | Lo anterior, `npm run lint` y verlo en el navegador (skill `run`) |
| Rutas de `src/app/api` | Prueba de la ruta, incluidos origen y límite de peticiones |
| Java | CI (`testDebugUnitTest` y lint de Android) |
| Antes de cada push con código | `npm run lint`, `npm run typecheck` y `npm test` |

Varias pruebas leen el código fuente como texto y fallan si se renombra o mueve algo. Entiende qué protegen antes de cambiarlas.

## Skills

| Skill | Cuándo |
|---|---|
| `graphify` | Preguntas sobre relaciones en el código, sobre todo si existe `graphify-out/` |
| `code-review` | Antes del push de un cambio con lógica |
| `security-review` | Sesiones, CORS, rutas de API, descargas o actualizaciones |
| `simplify` | Después de que algo funcione, para limpiarlo |
| `ui-ux-pro-max` | Diseñar o corregir pantallas |
| `run` | Ver un cambio funcionando en la app |
| `loop` | Repetir una revisión con intervalo |
| `claude-api` | Solo si se añade una función que use Claude |

## Al terminar

1. Añade una entrada en la bitácora con lo hecho y lo comprobado.
2. Actualiza los pendientes: tacha lo resuelto y anota lo encontrado.
3. Si cambió la estructura o un método del diccionario, corrige ese documento.
4. Commit y push a `neutron`.
