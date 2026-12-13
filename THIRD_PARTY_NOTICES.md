# Atribución y licencias de terceros · ONDA

## Spotui / motor Spotify preexistente

`src/lib/spotui-engine.ts` ya declara un port directo de archivos `SpotifyAuth.kt`, `SpotifyHashProvider.kt` y `Spotify.kt` de **H4zh4n/Spotui**. Se conserva esa atribución. El proyecto Spotui se publica bajo **GNU GPL versión 3**:

- https://github.com/H4zh4n/Spotui
- https://github.com/Spotui/Spotui
- Texto: `licenses/GPL-3.0.txt`.

Esta adaptación incorpora un shell Capacitor y servicios Android nuevos; no copia ni integra el downloader FLAC de Spotui. No afirma obtener audio Spotify ni calidad lossless.

**Redistribución:** un APK que incorpore material GPL está sujeto a las condiciones GPL aplicables. Conserva los avisos y facilita a sus destinatarios el código fuente correspondiente a esa versión, incluidos cambios e instrucciones/scripts necesarios para compilarlo, según GPLv3. Añadir solo este documento no sustituye el cumplimiento de las obligaciones de distribución ni una revisión del alcance de las licencias del código preexistente. No presentes este port como software propio cerrado sin atender esas condiciones.

## NewPipe Extractor incorporado en Android

La corrección de audio incorpora **NewPipe Extractor v0.26.5**, de Team NewPipe / NewPipe e.V., bajo **GPL-3.0-or-later** (https://github.com/TeamNewPipe/NewPipeExtractor). Resuelve metadatos y las firmas del player desde el teléfono; no obtiene audio Spotify ni elimina DRM. Texto de licencia: `licenses/NewPipe-GPL-3.0.txt`. Su integración hace aplicables las obligaciones GPL de distribución al APK que lo enlaza: proporciona a sus destinatarios el código fuente correspondiente de esta aplicación y sus dependencias, no solo el binario.

NewPipe incluye Rhino (MPL-2.0), jsoup (MIT), protobuf (BSD-3-Clause) y nanojson (Apache-2.0); se conservan sus licencias de origen y referencias.

## Rubber Band Library incorporada en Android

El cambio de tono nativo incorpora **Rubber Band Library v4.0.0**, de Particular Programs Ltd. / Breakfast Quay, bajo **GPL-2.0-or-later** (https://github.com/breakfastquay/rubberband). Se compila desde su código fuente (`android/app/src/main/cpp/rubberband`) como `libondapitch.so`; se usa bajo la opción «o posterior», compatible con la GPL-3.0 que ya aplica al APK por NewPipe. Texto de licencia: `licenses/RubberBand-GPL-2.0.txt`.

## Frameworks y recursos incluidos

| Componente | Origen | Licencia / aviso |
| --- | --- | --- |
| Capacitor core/Android y plugins App, Browser, Network, Preferences, Share | https://github.com/ionic-team/capacitor y repositorios `capacitor-plugins` | MIT; `licenses/Capacitor-MIT.txt` y archivos de plugins |
| React / React DOM | https://github.com/facebook/react | MIT; `licenses/React-MIT.txt` |
| Next.js | https://github.com/vercel/next.js | MIT; `licenses/Next-MIT.txt` |
| Media3, WorkManager, AppCompat y demás AndroidX | https://android.googlesource.com/platform/frameworks/support/ | Apache-2.0; `licenses/AndroidX-Apache-2.0.txt` |
| Framer Motion | https://github.com/motiondivision/motion | MIT; `licenses/Motion-MIT.txt` |
| Lucide | https://github.com/lucide-icons/lucide | ISC; `licenses/Lucide-ISC.txt` |
| SWR | https://github.com/vercel/swr | MIT; `licenses/SWR-MIT.txt` |
| Inter (archivos `.woff2` ya presentes) | https://github.com/rsms/inter | SIL Open Font License 1.1; `licenses/Inter-OFL.txt` |
| Gradle wrapper | https://github.com/gradle/gradle | Apache-2.0; se conservan cabeceras originales |

Las versiones exactas JavaScript están fijadas en `package-lock.json`; las nativas se declaran en los archivos Gradle. Las dependencias del backend y herramientas de desarrollo conservan sus respectivos avisos en sus distribuciones. Consulta también sus licencias antes de distribuir el servidor o redistribuir esas dependencias.

El build móvil incorpora este aviso y los textos de `licenses/` como recursos locales del APK. No incluye credenciales, claves de firma ni dependencias de desarrollo completas.

## Servicios y marcas

- Spotify, YouTube/YouTube Music y Piped son proveedores externos, no componentes redistribuidos aquí. ONDA no está afiliada a ellos. Metadatos, portadas y audio pertenecen a sus titulares y su disponibilidad está sujeta a condiciones y derechos de uso.
- Letras: Spotify cuando la fuente está disponible, y LRCLIB (https://lrclib.net) como respaldo. La interfaz atribuye la fuente real; no presupone que cualquier letra esté libre de derechos.
- Las llamadas nativas Innertube usan configuraciones de protocolo/cliente equivalentes a las del motor web preexistente (`src/lib/innertube.ts`, que acredita yt-dlp). No se integra código de descifrado DRM ni se garantiza acceso a medios restringidos.
- Usa descargas/exportación únicamente con contenido y permisos que te permitan hacerlo.
