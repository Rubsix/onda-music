# Diccionario de métodos

Los métodos que más conviene conocer antes de tocar ONDA, por tema. No es una lista completa. Se citan por nombre y archivo, sin número de línea, para que no caduque: búscalos con `git grep -n nombre`.

## Reproductor: contrato común

`src/hooks/player-context.ts`

| Método | Qué hace |
|---|---|
| `usePlayer()` | Estado y controles. Vuelve a renderizar cerca de una vez por segundo. |
| `usePlayerControls()` | Lo mismo sin la posición. Es la opción normal para pantallas. |
| `usePlayerClock(ms)` | Posición fluida; solo renderiza el componente que lo usa. |
| `play(tracks, index, contextId)` | Sustituye la cola y reproduce. |
| `syncQueue(tracks, index, contextId)` | Cambia la cola sin reiniciar lo que suena. |
| `removeTracksFromQueue(keys)` | Quita canciones; su promesa se cumple cuando el reproductor ya las soltó y se puede borrar el archivo. |
| `setPlaybackPaused(paused)` | Fija la pausa sin alternarla. Es la que usa Jam. |
| `setShuffleMode(mode, …)` | Cambia el modo y reordena la cola. |
| `setTransientGain(gain)` | Baja el volumen un momento, por ejemplo cuando habla Livi, sin cambiar el del usuario. |

## Reproductor web

`src/hooks/player.tsx` (internos salvo los que exporta)

| Método | Qué hace |
|---|---|
| `resolveVideo(track, retry, exclude)` | Devuelve el video de una canción: memoria, `localStorage` o servidor. |
| `primeVideoIds(tracks, limit)` | Adelanta esa búsqueda para una lista, tres a la vez. |
| `ensureStream(videoId)` | Enlace de audio directo, con caché de 4 horas y memoria de fallos de 5 minutos. |
| `raceStream(videoId)` | Compite entre servidor y Piped; gana el primer enlace. |
| `makeAudioShim(audio)` | Da a `<audio>` la misma interfaz que el iframe de YouTube. |
| `loadTrack(track)` | Carga una canción, vigila si se atasca y cancela la carga anterior. |
| `step(dir, auto)` | Avanza o retrocede y decide qué hacer al final de la cola. |
| `runCrossfade` / `completeFadeNow` | Ejecuta el fundido o lo termina de inmediato. |
| `playInGesture()` | Recarga dentro del toque del usuario cuando el navegador bloqueó el inicio. |
| `lastStreamDiag()` | Resume la última carrera de enlaces; útil para depurar. |

## Contexto, cola y modos

| Método | Archivo | Qué hace |
|---|---|---|
| `getQueueEndPolicy(contextId)` | `playback-context.ts` | Qué pasa al acabar la cola: radio, continuación, fin o autoplay. |
| `isUntrackedPlaybackContext(contextId)` | `playback-context.ts` | Indica si la escucha no debe contar. Incluye la sesión privada. |
| `capturePlaybackCursor` / `isPlaybackCursorCurrent` | `playback-context.ts` | Evitan que una respuesta tardía cambie una selección nueva. |
| `resolveModeBase(base, queue, seed)` | `shuffle-modes.ts` | Recupera la lista original antes de aplicar otro modo. |
| `perceivedShuffle(tracks, …)` | `shuffle-modes.ts` | Aleatorio que evita repetir artista o álbum seguidos. |
| `trueShuffle(tracks)` | `shuffle-modes.ts` | Aleatorio puro, sin ese criterio. |
| `buildSmartShuffleQueue(…)` | `shuffle-modes.ts` | Intercala una recomendación por cada dos canciones. |
| `organizeByThemes(tracks)` | `shuffle-modes.ts` | Agrupa la lista por temáticas. |
| `registerModeSource` / `resolveModeSource` | `mode-sources.ts` | Guardan o reconstruyen la lista original de un contexto. |
| `songIdentity(track)` | `radio-sources.ts` | Reconoce la misma canción aunque venga de otra fuente. |

Los archivos sin ruta de esta tabla y las siguientes están en `src/lib`.

## Servidor y sesión

| Método | Archivo | Qué hace |
|---|---|---|
| `apiFetch(path, init)` | `backend.ts` | Llama a la API en web y Android. Úsalo en lugar de `fetch`. |
| `sp(path)` | `api.ts` | Petición a Spotify a través del servidor. |
| `spAll` / `spAllFast` / `spAllFastStreaming` | `api.ts` | Listas paginadas: en serie, en paralelo o entregando por partes. |
| `useSpAllFast(…)` | `use-sp-fast.ts` | Versión en hook, con caché y actualización. |
| `getClientSession` / `setClientSession` | `session-client.ts` | Leen y guardan la sesión. En Android, los secretos van a Keystore. |
| `hasSameOrigin(request)` | `request-security.ts` | Rechaza cambios que vengan de otra web. |
| `isTrustedNativeRequest(request)` | `request-security.ts` | Reconoce a la app; solo entonces se aceptan credenciales en cabeceras. |
| `withCors` / `applyCorsHeaders` | `cors.ts` | Aplican CORS sin abrirlo a todos. |
| `checkRateLimit(…)` | `rate-limit.ts` | Límite de peticiones con Redis o, sin él, por proceso. |

## Spotify

| Método | Archivo | Qué hace |
|---|---|---|
| `resolveSpotuiSession(headers)` | `spotui-engine.ts` | Obtiene la sesión desde cookies o cabeceras de la app. |
| `fetchWebPlayerToken(spDc, spKey)` | `spotui-engine.ts` | Cambia la cookie por un token temporal. |
| `gqlQuery(…)` | `spotui-engine.ts` | Consulta GraphQL; prueba hashes anteriores si el actual falla. |
| `parseGqlTrack(data)` | `spotui-engine.ts` | Convierte una canción de GraphQL al formato interno. |
| `spotuiSearch`, `spotuiGetPlaylistItems`, `spotuiGetTrackRadio`, `spotuiGetLyrics` | `spotui-engine.ts` | Búsqueda, playlist, radio y letras. |
| `createSpotifyPlaylist` / `replaceSpotifyPlaylistItems` | `spotify-writes.ts` | Crean una playlist o reemplazan todo su contenido. |
| `toTrack(spTrack)` | `types.ts` | Convierte al tipo `Track` que usa toda la app. |

## YouTube en el servidor

`youtube-server.ts`

| Método | Qué hace |
|---|---|
| `resolveVideo(…)` | Encuentra el video que mejor coincide con una canción. |
| `scoreYoutubeCandidate(…)` | Puntúa un candidato por título, artista, duración, álbum y versión. Equivale a `SongScorer.java`; `scorer-parity.test.ts` falla si sus listas de palabras dejan de coincidir. |
| `albumVariant(album)` | Detecta si el álbum es en vivo o acústico. |
| `searchYouTubeTracks` / `searchYouTubeVideos` | Búsqueda de canciones y de videos. |
| `AudioLinkCache` / `shareableUntil(url, now)` | En `audio-link-cache.ts`: guardan los enlaces de audio solo mientras les quede vida suficiente. |
| `radioFor` / `videoRadioFor` | Radio musical y radio de videos parecidos. |

## Android

| Método | Clase | Qué hace |
|---|---|---|
| `setQueue(…)` | `OndaPlaybackService` | Sustituye la cola y prepara Media3. |
| `updateQueue(…)` | `OndaPlaybackService` | Cambia la cola y conserva la canción activa y su búfer. |
| `control(action, value)` | `OndaPlaybackService` | Play, pausa, salto, volumen, repetición, temporizador y más. |
| `warmNext()` | `OndaPlaybackService` | Prepara las cuatro siguientes. |
| `maybeRadio()` | `OndaPlaybackService` | Añade recomendaciones cerca del final. |
| `snapshot(includeQueue)` | `OndaPlaybackService` | Estado que recibe la interfaz. |
| `restoreQueue()` / `save(…)` | `OndaPlaybackService` | Recuperan y guardan la sesión; siempre vuelve en pausa. |
| `mixTick()` / `crossfadeTick()` | `OndaPlaybackService` | Avanzan la transición del mezclador o el fundido. |
| `TransitionProgram.speedFor(…)` / `loopMs(…)` | `TransitionProgram` | Velocidad de la canción que entra (beatmatching o a mano) y largo del bucle. Réplicas en `src/lib/transitions.ts`; la tabla `transition-parity.json` comprueba que dan lo mismo. |
| `setLoop(ms)` | `TransitionFxAudioProcessor` | Bucle de la canción que sale durante la transición (0 lo apaga). |
| `cachedAnalyses({ keys })` | `OndaPlugin` | BPM y tonalidad ya analizados, sin pedir nada a YouTube. En la interfaz, `useMixAnalyses()`. |
| `coverUrl(url, size)` | `src/lib/cover-url.ts` | La misma portada a 300 o 640 px (Spotify, mosaicos, Google, YouTube). `Cover` la usa con `size`. |
| `sharePngImage()` / `savePngImage()` | `src/lib/share-image.ts` | Compartir o guardar un PNG; en Android, `Onda.shareImage` y `Onda.saveImage` (galería). |
| `renderShareCard()` / `shareTrackCard()` / `saveCoverImage()` | `src/lib/share-card.ts` | Tarjetas de canción y letra 1080×1920 y guardar la portada. |
| `publishAvailableUpdate()` / `openAvailableUpdate()` / `useAvailableUpdate()` | `src/lib/update-store.ts` | Versión nueva del APK por instalar; la usa `UpdateAvailableButton` en la barra superior. |
| `updateMixPreview({ program, durationMs })` | `OndaPlugin` → `OndaPlaybackService.updateMixPreview` | Cambia las capas de la vista previa del editor sin reiniciarla. |
| `songSpeedFor()` / `applySongSpeed()` / `deckSpeed()` | `OndaPlaybackService` | Velocidad de la canción entera en el Mix de su playlist (`speeds`), por la velocidad global. |
| `speedWithSongs()` / `songSpeed()` | `transitions.ts` y `TransitionProgram.java` | Velocidad de B contando la de cada canción; −30..30 % a factor. |
| `keyframesFromProgram()` / `customLanePatch()` / `keyframeAt()` | `transitions.ts` (réplica `TransitionProgram.keyframeAt`) | Capas dibujadas a mano («Personalizar»). |
| `setSongSpeed()` / `songSpeedFor()` | `transitions.ts` | Guardan y leen la velocidad de una canción en el Mix de una playlist. |
| `MixEditor` | `src/components/mix/MixEditor.tsx` | Editor de transiciones de ONDA Test; `TransitionEditor` lo elige según el canal. |
| `SongSpeedSheet` / `CamelotWheelSheet` | `src/components/mix/MixSheets.tsx` | Hoja de velocidad de la canción y rueda Camelot. |
| `eqResponseDb(gains, freq)` | `equalizer.ts` | Respuesta del ecualizador en dB para dibujar su curva (mismos biquads RBJ que suenan). |
| `saveCustomEQ` / `deleteCustomEQ` / `applyEQGains` | `equalizer.ts` | «Mis ajustes»: hasta 6 ajustes propios del ecualizador; aplicar uno es un solo envío al motor. |
| `update(…, trebleDb, vocalCut)` | `ToneShapingAudioProcessor` | Carácter del sonido con Brillo (estante 8 kHz) y Quitar voz (centro sobre 150 Hz). |
| `setMode(MODE_PENDULUM)` | `Spatial8dAudioProcessor` | Recorrido del 8D: órbita alrededor de la cabeza o péndulo de oído a oído. |
| `LOFI / ECHO / CHORUS / TREMOLO` | `CreativeFxAudioProcessor` | Efectos creativos nuevos; las líneas de retardo se vacían al cambiar de efecto. |
| `setReverb(send)` | `TransitionFxAudioProcessor` | Envío a la reverberación de la transición (3 s de cola). |
| `finishCrossfade()` | `OndaPlaybackService` | Cambia de deck al acabar el fundido. También se llama si el deck viejo salta solo a la canción entrante; cancelar ahí la reiniciaba desde 0. |
| `prefetch` / `prefetchMatch` / `prefetchVisible` | `SongResolver` | Adelantan el enlace o solo la coincidencia. |
| `forgetAllSources()` | `SongResolver` | Descarta los enlaces al cambiar de red. |
| `DownloadWorker` | clase | Descarga con reintentos y guarda archivo e índice juntos. |
| `DownloadStore.completedFile(…)` | `DownloadStore` | Archivo descargado de una canción, si existe. |
| `SecureSessionStore` | clase | Cifra la sesión con Android Keystore. |
| `RequestBudget` | clase | Frena las peticiones para que YouTube no bloquee la red. |
| `withWorkingIdentity(…)` | `YoutubeExtractor` | Comprueba una vez cada identidad de YouTube y la cambia si sus enlaces se cortan. Tras dos respuestas dudosas deja de preguntar, para no frenar cada arranque. En el servidor, `visitorDataFor` (`innertube-visitor.ts`). |
| `refusal` | `YoutubeExtractor` | Traduce una respuesta distinta de `OK`: edad, bloqueo de la red o canción sin audio. |
| `isAgeRestricted` | `AudioFailure` | Indica si el fallo es por restricción de edad. Es definitivo, pero solo para ese video. |
| `AndroidUpdateManager` | clase | Descarga y verifica una actualización. |

El puente entre TypeScript y Java es `Onda` (`native.ts`), implementado en `OndaPlugin.java`. `isAndroid()` indica si se está dentro de la app.

## Datos del usuario

| Método | Archivo | Qué hace |
|---|---|---|
| `useLikes(…)` / `setTracksLiked(…)` | `src/hooks/useLikes.ts` | Me gusta con respuesta inmediata y envío a Spotify. |
| `getLocalLikedEntries()` | `src/hooks/useLikes.ts` | Me gusta guardados en este dispositivo. |
| `useLocalPlaylists()` | `src/hooks/useLocalPlaylists.ts` | Playlists locales, con papelera. |
| `recordListeningTrack(…)` | `listening-history.ts` | Registra una escucha sin duplicarla. |
| `recordTrackPlay` / `recordEarlySkip` | `taste-profile.ts` | Ajustan el perfil de gustos. |
| `getTasteSnapshot()` | `taste-profile.ts` | Artistas y canciones favoritos del momento. |
| `syncMusicCloudNow()` | `music-cloud-sync.ts` | Envía el estado local, recibe el combinado y lo aplica. |
| `mergeMusicSyncStates(…)` | `music-sync-contract.ts` | Combina dos estados. Un dato nuevo sincronizado empieza aquí. |
| `fitMusicSyncState(state)` | `music-sync-contract.ts` | Recorta la copia para que quepa en un envío: deja lo más reciente y avisa con `trimmed`. |
| `queueDownloads(…)` / `removeTrackOffline(…)` | `downloads.ts`, `offline.ts` | Encolan o borran descargas. |

## DJ Livi, Jam y buzón

| Método | Archivo | Qué hace |
|---|---|---|
| `parseDjRequest(texto)` | `dj-nlu.ts` | Convierte una petición en intención, artistas, cantidad y duración. |
| `applyRefinement(…)` | `dj-refine.ts` | Ajusta una selección ya hecha. |
| `synthesizeLiviSpeech(…)` | `dj-tts.ts` | Genera la voz en el servidor. |
| `speakLiviSpanish(…)` | `src/components/DjLivi.tsx` | Habla con la mejor voz disponible y baja la música. |
| `createJamSession` / `joinJam` / `heartbeatJam` | `jam-store.ts` | Crean un Jam, entran y publican el estado del anfitrión. |
| `mutateStoredJam(…)` | `jam-persistence.ts` | Cambia un Jam guardado dentro de una transacción. |
| `shouldHardSyncJamPosition(…)` | `jam-playback-sync.ts` | Decide si el invitado debe saltar para igualar la posición (más de 1 s de diferencia, con pausa entre saltos). |
| `startJamDuel` / `voteJamDuel` / `finishJamDuel` | `jam-store.ts` | Duelo del Laboratorio: abre uno entre dos canciones, un voto por persona, y devuelve la ganadora (`duelWinner`). |
| `duelCandidates` / `queueWithNext` | `lab/jam-duel.ts` | Elige las dos siguientes distintas de la cola y pone la ganadora justo después. |
| `useLabAccess` / `useLabFeature` | `lab/flags.ts` | Qué ve cada canal: el Laboratorio completo en ONDA Test, «Extras» en la oficial y nada en la web. |
| `useLyricsBelow` | `lyrics-below.ts` | Traducción debajo de cada línea de la letra, si está activa en Configuración. |
| `makeStatusClip` / `clipSpanForLines` | `status-clip.ts` | Crea el video del clip, y calcula el tramo de audio de las líneas elegidas. |
| `PluginArgs.toLong` | `PluginArgs.java` | Lee números de JavaScript en el plugin (`getLong` de Capacitor no acepta Integer). |
| `AudioEvents` | `AudioEvents.java` | Historial guardado de rechazos de YouTube (hora, red, motivo), para revisar bloqueos días después. |
| `retryWithNewIdentity` | `SongResolver.java` | Antes de dar la red por bloqueada, repite la canción con otra identidad, dentro del tope `identityChanges`. |
| `GestureRules` | `GestureRules.java` | Reglas de los gestos: golpes de una sacudida y pasadas de la mano. |
| `setJamQueueMode` / `addJamQueueTrack` / `removeJamQueueTrack` | `jam-store.ts` | Modos de la cola del Jam y cambios de los invitados, que el anfitrión aplica en su latido. |
| `applyJamQueueOps` | `jam-queue-modes.ts` | Aplica a la cola del anfitrión lo añadido o quitado por los invitados. |
| `setJamQueueBridge` | `jam-queue-bridge.ts` | Desvía «Añadir a la cola» y «Quitar» del invitado hacia el Jam. |
| `publishTaste` / `getFusion` | `social-store.ts` | Muestra de gustos que comparto con mis amigos, y la mía junto a la de un amigo. |
| `buildGroupFusion` / `tasteAffinity` | `lab/fusion.ts` | Mezcla de gustos de 2 o más personas y el porcentaje de afinidad. |
| `generateFusionTracks` | `lab/fusion-playlist.ts` | Arma la playlist fusión con los gustos actuales de los amigos; la usa también la renovación diaria. |
| `getSharedPlaylist` / `editSharedPlaylist` | `social-store.ts` | Playlist en común entre dos amigos del chat (hasta 100). |
| `syncChatAlerts()` | `social-client.ts` | Le pasa a Android la identidad del chat para los avisos de mensajes, o los apaga. |
| `ChatAlerts.pending(…)` / `ChatCheckWorker` | Android | Qué mensajes avisar y el trabajo en segundo plano que revisa el buzón. |
| `ClipMaker.make(…)` | Android | Clip para estados: MP4 con la tarjeta y el audio del tramo (Media3 Transformer). |
| `LyricsTranslation.chunks` / `parsePerLine` / `parseJoined` | Android | Parte la letra para el traductor y coloca cada traducción en su línea. |
| `translateLyricLines(…)` | `lab/translate.ts` | Traduce la letra al español (en el teléfono en Android, en el servidor en la web) y la guarda. |
| `mixWeeklyOfflineTracks(liked, fresh, count, newShare)` | `offline-weekly.ts` | Mezcla «Sin conexión»: `newShare` % de nuevas y el resto de las que te gustan, intercaladas; un lado completa al otro si no alcanza. |
| `getWeeklyOfflineSettings` / `saveWeeklyOfflineSettings` | `offline-weekly.ts` | Activada, cantidad (10–60) y porcentaje de nuevas de «Sin conexión». Guardar con `refreshNow` la vuelve a armar al momento. |
| `planJamCorrection(…)` | `jam-playback-sync.ts` | Qué hace el invitado con la diferencia: nada (≤ 60 ms), acelerar o frenar hasta un 4 % (`nudge`) o saltar (`seek`). Su gemelo nativo es `JamSync.plan`. |
| `createJamClock()` | `jam-playback-sync.ts` | Diferencia entre el reloj del teléfono y el del servidor (`serverTime` de cada respuesta del Jam); usa la muestra con el viaje más corto. Nativo: `JamSync.Clock`. |
| `jamTargetPositionMs(…)` | `jam-playback-sync.ts` | Posición del anfitrión ahora: `positionMs` + tiempo desde `positionAt` (hora del servidor) + ajuste manual del invitado. Nativo: `JamSync.targetPosition`. |
| `loadJamLatency` / `saveJamLatency` | `jam-playback-sync.ts` | Ajuste de retraso del invitado (±500 ms, pasos de 50), guardado en el teléfono. |
| `PlayerApi.setSyncRate(rate)` | `player-context.ts` | Velocidad de ajuste del Jam (0.96 a 1.04), aparte de la velocidad del usuario. Web: solo el motor de audio directo. Android: `Onda.setJamTuning({ nudge })`. |
| `Onda.setJamTuning({ nudge?, latencyMs? })` | `native.ts` / `OndaPlugin.java` | Pasa al servicio nativo la velocidad de ajuste y el retraso manual del invitado. |
| `cleanPositionAt(raw, now)` | `jam-store.ts` | Acepta la hora en que el anfitrión midió su posición solo si es creíble (de 5 s antes a ahora). |
| `createMail` / `openMail` / `revokeMail` | `mail-store.ts` | Crean, abren y anulan una dedicatoria. |
| `registerProfile` / `authenticate` | `social-store.ts` | Crean el perfil del chat (código de amigo y clave) y comprueban la clave en cada petición. |
| `addFriendByCode` / `respondToRequest` / `removeFriend` | `social-store.ts` | Solicitudes de amistad; si los dos se agregan, quedan como amigos directamente. |
| `sendMessage` / `readConversation` / `getInbox` | `social-store.ts` | Mensajes de texto, canción o Jam; lectura con `since` y lista con no leídos y «Visto». |
| `getSocialKv()` | `social-kv.ts` | Redis (Upstash) del chat, o memoria en desarrollo y pruebas. |
| `openAccountDrawer()` / `AccountDrawer` | `src/components/AccountDrawer.tsx` | Panel lateral de la cuenta en el teléfono: perfil, ajustes, Jam, fiesta, amigos y mensajes. |
| `usePanelDragDismiss(panel, scroll, fondo, onClose)` | `src/hooks/usePanelDragDismiss.ts` | Arrastrar el reproductor hacia abajo siguiendo el dedo; `shouldDismissPanel` decide si se cierra. |
| `useSocial()` / `shareToFriend(…)` | `social-client.ts` | Estado del chat en la app y evento para enviar una canción o un Jam a un amigo. |

## Interfaz

| Elemento | Archivo | Qué hace |
|---|---|---|
| `MusicApp` | `src/components/MusicApp.tsx` | Navegación, diálogos y procesos de fondo. |
| `TrackTable`, `DetailHeader`, `Cover`, `HeartBtn` | `src/components/ui.tsx` | Piezas comunes de las pantallas. |
| `useAndroidBack(…)` | `src/hooks/useAndroidBack.ts` | Permite que un panel responda al botón Atrás. |
| `useDismiss(…)` | `src/hooks/useDismiss.ts` | Cierra una ventana con Atrás y con Escape. Es lo que debe usar una ventana nueva. |
| `tap` | `globals.css` | Utilidad CSS: amplía a 44 px la zona táctil de un botón pequeño sin cambiar cómo se ve. Necesita `relative` o `absolute`. |
| `bg-canvas` / `--color-canvas` | `globals.css` | Fondo de la app. Un color del tema no puede llamarse como un tamaño de letra (`base`, `sm`, `lg`…): Tailwind convertiría `text-base` en ese color. |
| `tracksRequireLocalOnlyPlaylist(…)` | `playlist-sources.ts` | Indica si una lista debe crearse solo en ONDA porque lleva canciones que no están en Spotify. Toda llamada a `createPlaylist` con canciones de YouTube lo usa. |
| `toast(…)` | `toast.ts` | Aviso breve. |
| `useLabEnabled()` | `lab/flags.ts` | Indica si el Laboratorio está disponible. Usa `detectChannel()`. |
| `OnlyOn` | `channel.tsx` | Muestra su contenido solo en los canales indicados (`android-test`, `android`, `web`) y `fallback` en el resto. No muestra nada mientras se averigua el canal. |
| `useChannel()` / `detectChannel()` / `isOn(…)` | `channel.tsx` | Canal actual: ONDA Test (id `.test`), app oficial o web. Si Android no responde, asume la app oficial. |
| `PlaylistModeBar` | `src/components/ui.tsx` | Modos de reproducción de una lista. En ONDA Test: con `besidePlay` (Playlist y Tus me gusta) no se ve, porque los modos están en el aleatorio junto al play; sin él, un solo botón con menú (`PlaylistModeMenu`). En la app oficial y la web, los cuatro botones (`PlaylistModeChips`). Siempre registra la lista canónica (`registerModeSource`). |
| `usePlaylistModes(…)` | `src/components/ui.tsx` | Opciones de los cuatro modos para una lista (activar, cambiar, «Orden original»). Lo usan el menú y el aleatorio junto al play. |
| `ShuffleToggle` | `src/components/CollectionControls.tsx` | Aleatorio junto al play. En ONDA Test abre la hoja «Modo de reproducción» (Orden normal + cuatro modos) y su icono muestra el modo activo; en la app oficial y la web alterna el aleatorio. |

| `wheelTarget` / `genreAt` / `pickTurnTracks` / `turnFinished` | `src/lib/lab/genre-roulette.ts` | Ruleta de géneros: dónde se detiene la rueda, las 10 canciones del turno y cuándo termina. Contexto `lab:genre` (cola finita). |
| `pickArtistMatch` / `trackCreditsArtist` | `src/lib/dj-artist-match.ts` | DJ: elegir el artista pedido entre los resultados y saber si una canción lo acredita (por id o nombre completo). |
| `detectArtistWithVibe` | `dj-nlu.ts` | «Bad Bunny para el gym», «algo como X pero más tranquilo»: artista + ánimo (intención `hybrid`). |
| `normalizeDjPhrasing` | `dj-nlu.ts` | «ayúdame a crear una cola de canciones de X de 2 horas» -> «pon 2 horas de canciones de X» antes de interpretar. |
| `detectExclusion` | `dj-nlu.ts` | «sin reggaetón», «no me pongas a X», «quita las canciones de X»: intención `exclude`, que se resuelve en el teléfono. |
| `detectRefine` / `refineWithoutSession` | `dj-nlu.ts` | «algo más movido/tranquilo/viejo»: ajusta la última selección; sin sesión, el servidor lo convierte en un ánimo. |
| `detectHistory` / `detectSoundtrack` | `dj-nlu.ts` | «lo que escuché ayer» (historial local) y «música de la película X» (banda sonora). |
| `withoutExcludedArtists` | `DjLivi.tsx` | Filtra de una selección los artistas que el usuario pidió no escuchar en la sesión. |
| `requestedOnlyArtists` / `keepRequestedArtists` | `dj-artist-match.ts` | En el teléfono: si la petición es solo de artistas, deja fuera lo que el servidor coló de otros. |
| `dominantSessionArtists` | `dj-live.ts` | Artistas de los que es una sesión del DJ; la radio infinita sigue con ellos. |
| `isFixedOrderContext` / `QueueModes.fixedOrderContext` | `playback-context.ts` / `QueueModes.java` | Colas que ignoran repetir y aleatorio (turnos de la Ruleta de géneros). |

