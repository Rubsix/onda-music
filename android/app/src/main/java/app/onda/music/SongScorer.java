package app.onda.music;

import java.text.Normalizer;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Puntua qué tan bien un video encontrado corresponde a lo que el usuario pidió.
 * Misma lógica para los dos buscadores (NewPipe e Innertube): sin llamadas de red
 * extra, solo evalúa título/canal/duración que ya vienen en los resultados.
 *
 * Reglas base:
 * - Rechazo duro por duración: si se conoce la duración pedida y la real difiere
 *   más de max(30 s, 30 %), no es el contenido (evita "busqué un podcast y sonó
 *   reguetón", donde antes la duración solo restaba unos puntos).
 * - Descriptores de VERSIÓN no pedidos (en vivo, cover, slowed, karaoke, remix...)
 *   restan fuerte: evitan que suene "otra versión" de la canción.
 * - Bonus si el canal contiene al artista completo (canal oficial o "Topic").
 * - Rejilla fina por duración cercana para desempatar opciones buenas.
 *
 * Reglas v10 (elegir la VERSIÓN exacta pedida, p. ej. «Tengo Ganas» clásica /
 * 2.0 / en vivo de Andrés Cepeda):
 * - «En vivo» y «Live» (o «acústico» y «unplugged») son la misma variante en
 *   idiomas distintos: se aceptan y cuentan como cobertura entre sí.
 * - Si la pista PIDE una variante (en vivo / acústica), los candidatos sin esa
 *   variante se descartan: pedir el en-vivo nunca debe sonar como estudio.
 * - Números cortos del título («2.0», «Pt. 2») identifican la grabación: el
 *   candidato debe contenerlos, y los números no pedidos en el candidato restan.
 * - La cobertura mínima se evalúa sobre el TÍTULO BASE (antes de «(...)», «[...]»
 *   o « - »): un sufijo largo de sala/gira no impide encontrar el en-vivo real.
 *
 * Reglas v12 («Tengo Ganas» en vivo sonaba como la 2.0):
 * - Spotify suele titular la pista en vivo solo «Tengo Ganas» y poner «En Vivo» en
 *   el ÁLBUM. Un álbum claramente en vivo/acústico pide esa variante igual que el título.
 * - Un número pegado al título base («tengo ganas 2 0») sin pedirlo es OTRA grabación:
 *   rechazo duro, no solo resta (con Maluma en ambas, la 2.0 llegaba a superar el umbral).
 * - En una variante en vivo pedida, el año del concierto («El Campín 2025») no resta.
 *
 * Reglas v13 («busqué una canción y sonó otra» del mismo artista):
 * - Antes solo se exigía que el video CONTUVIERA las palabras pedidas; las palabras DE MÁS
 *   no restaban. «Tengo Ganas» aceptaba «Tengo Ganas De Ti» y «Talk» aceptaba «Talk Is
 *   Cheap» del mismo artista, con duración parecida. Ahora se toma el nombre de la canción
 *   del video (sin artista, «(...)», «[...]», feat. ni ruido como «Official Video») y cada
 *   palabra no pedida resta; si sobran 2 o más y son tantas como las del título pedido, es
 *   OTRA canción y se rechaza.
 * - Subir la versión borra los emparejamientos guardados con la regla vieja.
 *
 * Reglas v14 (discos que se llaman como la canción):
 * - El título base se busca solo en el TÍTULO del resultado. El canal de YouTube Music trae
 *   también el álbum, y al pedir «After Hours» cualquier canción de ese disco («Faith»)
 *   parecía tener el título completo.
 *
 * Reglas v11:
 * - El título base pesa 55 puntos y la cobertura del título completo 10; así los
 *   créditos de invitados y el sufijo de álbum no esconden la grabación correcta.
 */
public final class SongScorer {
    /** Súbelo al cambiar las reglas: invalida coincidencias cacheadas con reglas viejas. */
    static final int VERSION = 14;
    /** Puntaje mínimo para aceptar un video como equivalente. */
    static final double ACCEPT_THRESHOLD = 60.0;

    /** Palabras que convierten un video en OTRA versión si la petición no las menciona. */
    private static final Set<String> VERSION_WORDS = new HashSet<>(Arrays.asList(
            "live", "vivo", "viva", "concierto", "directo", "concert", "tour",
            "acoustic", "acustica", "acustico", "unplugged",
            "cover", "covers", "karaoke", "instrumental", "instrumentales",
            "slowed", "sped", "speed", "nightcore", "reverb", "boosted",
            "remix", "remixes", "mashup", "extended", "edit",
            "dj", "mix", "set",
            "gameplay", "tutorial", "reaction", "reaccion", "review",
            "parody", "parodia", "loop", "8d", "asmr", "tribute", "tributo",
            "lyrics", "lyric", "letra"));
    /** Variantes que cambian la grabación; si la búsqueda no las pide, nunca son equivalentes. */
    private static final Set<String> HARD_VERSION_WORDS = new HashSet<>(Arrays.asList(
            "live", "vivo", "viva", "concierto", "directo", "concert", "tour",
            "acoustic", "acustica", "acustico", "unplugged", "cover", "covers", "karaoke",
            "instrumental", "slowed", "sped", "speed", "nightcore", "remix", "mashup",
            "extended", "edit", "loop", "8d", "tribute", "tributo", "parody", "parodia",
            "japanese", "japan", "jpn", "korean", "korea", "chinese", "mandarin",
            "english", "spanish", "thai", "french", "german", "version", "ver"));
    /** Sinónimos de «en vivo» entre idiomas: piden/entregan la misma variante. */
    private static final Set<String> LIVE_WORDS = new HashSet<>(Arrays.asList(
            "live", "vivo", "viva", "directo", "concierto", "concert", "tour"));
    /** Sinónimos de «acústico»: la otra familia de regrabaciones habituales. */
    private static final Set<String> ACOUSTIC_WORDS = new HashSet<>(Arrays.asList(
            "acoustic", "acustica", "acustico", "unplugged"));
    private static final long DURATION_HARD_MS = 30_000;
    private static final double DURATION_HARD_RATIO = 0.30;

    /**
     * @param title       título pedido.
     * @param artist      artista pedido (puede ir vacío).
     * @param expectedMs  duración pedida (0 si no se conoce).
     * @param foundTitle  título del video candidato.
     * @param uploader    canal del video candidato.
     * @param actualMs    duración del video en ms (0 si no se conoce).
     * @return puntaje (0 si la duración descarta la coincidencia por completo).
     */
    public static double score(String title, String artist, long expectedMs,
                               String foundTitle, String uploader, long actualMs) {
        return score(title, artist, expectedMs, foundTitle, uploader, actualMs, false);
    }

    /**
     * @param fromMusicCatalog el candidato viene del catálogo de canciones de
     *        YouTube Music (audio oficial de la distribuidora), no de un video
     *        subido por cualquier usuario: suma confianza como hace la web.
     */
    public static double score(String title, String artist, long expectedMs,
                               String foundTitle, String uploader, long actualMs,
                               boolean fromMusicCatalog) {
        return score(title, artist, expectedMs, foundTitle, uploader, actualMs,
                fromMusicCatalog, "", "");
    }

    /** También compara el álbum de Spotify con el álbum indicado por YouTube Music. */
    public static double score(String title, String artist, long expectedMs,
                               String foundTitle, String uploader, long actualMs,
                               boolean fromMusicCatalog, String wantedAlbum, String foundAlbum) {
        String wanted = normalize(title);
        String wantedArtist = normalize(artist);
        String candidate = normalize(foundTitle + " " + uploader);
        if (wanted.isEmpty() || candidate.isEmpty()) return 0;
        Set<String> wantedTitleWords = words(wanted);
        Set<String> wantedWords = words(wanted + (wantedArtist.isEmpty() ? "" : " " + wantedArtist));
        Set<String> wantedArtistWords = words(wantedArtist);
        Set<String> candidateWords = words(candidate);
        Set<String> candidateTitleWords = words(normalize(foundTitle));
        // La variante también puede venir solo en el álbum («Tengo Ganas» · «… En Vivo»).
        String albumVariant = albumVariant(wantedAlbum);
        boolean liveRequested = containsAny(wantedTitleWords, LIVE_WORDS) || "live".equals(albumVariant);
        boolean acousticRequested = containsAny(wantedTitleWords, ACOUSTIC_WORDS) || "acoustic".equals(albumVariant);
        if ("live".equals(albumVariant)) wantedWords.add("live");
        if ("acoustic".equals(albumVariant)) wantedWords.add("acoustic");
        for (String word : candidateTitleWords) {
            if (HARD_VERSION_WORDS.contains(word) && !versionWordRequested(word, wantedWords)) return 0;
        }
        // La variante pedida es obligatoria: pedir «(En Vivo)» no puede sonar como
        // la versión de estudio (o la «2.0») solo porque el título base coincide.
        if (liveRequested && !containsAny(candidateWords, LIVE_WORDS)) return 0;
        if (acousticRequested && !containsAny(candidateWords, ACOUSTIC_WORDS)) return 0;
        if (hasUnrequestedNumberAfterCore(title, foundTitle, wantedWords)) return 0;
        // Los números cortos del título («2.0» → 2 y 0) identifican la grabación.
        for (String word : wantedTitleWords) {
            if (word.matches("\\d{1,2}") && !candidateWords.contains(word)) return 0;
        }

        // Duración: una diferencia enorme significa OTRO contenido, no otra fuente.
        long delta = (expectedMs > 0 && actualMs > 0) ? Math.abs(actualMs - expectedMs) : -1;
        if (delta >= 0 && delta > Math.max(DURATION_HARD_MS, (long) (expectedMs * DURATION_HARD_RATIO))) return 0;

        double titleCoverage = coverage(wantedTitleWords, candidateWords);
        double coreCoverage = coverage(words(normalize(coreTitle(title))), candidateTitleWords);
        double artistCoverage = coverage(wantedArtistWords, candidateWords);
        // No aceptar coincidencias por el título solo: canciones de una palabra como
        // «Inevitable» aparecen en muchos artistas y no identifican una versión.
        // El mínimo se exige sobre el título base: el sufijo de sala/gira es opcional.
        if (coreCoverage < 0.6 || (!wantedArtistWords.isEmpty() && artistCoverage < 0.5)) return 0;
        // Palabras de más en el NOMBRE de la canción encontrada: otra canción del mismo artista.
        Set<String> wantedAll = new HashSet<>(wantedWords);
        wantedAll.addAll(words(normalize(wantedAlbum)));
        int extraWords = extraSongWords(title, foundTitle, wantedAll, wantedArtistWords);
        int wantedCoreSize = Math.max(1, words(normalize(coreTitle(title))).size());
        if (extraWords >= 2 && extraWords >= wantedCoreSize) return 0;

        // Spotify puede añadir feat. y procedencia del álbum al título; no todos
        // los resultados de YouTube repiten ese sufijo aunque sea la misma pista.
        double points = coreCoverage * 55.0 + titleCoverage * 10.0;
        if (!wantedArtistWords.isEmpty()) {
            points += artistCoverage * 35.0;
            // El canal oficial (o el autogenerado "Topic") suma confianza sin costo extra.
            String channel = normalize(uploader);
            if (!channel.isEmpty() && words(channel).containsAll(wantedArtistWords)) points += 6;
        }

        // Versiones no pedidas: en vivo / cover / slowed / karaoke / remix... penalizan fuerte.
        int unexpected = 0;
        for (String word : candidateWords) {
            if (VERSION_WORDS.contains(word) && !versionWordRequested(word, wantedWords)) unexpected++;
        }
        points -= Math.min(50, unexpected * 20L);
        // Números no pedidos en el título del candidato («Tengo Ganas 2.0» cuando se
        // pidió la clásica): es otra grabación, debe quedar debajo de la original.
        int unexpectedNumbers = 0;
        for (String word : candidateTitleWords) {
            if (!word.matches("\\d{1,4}") || wantedWords.contains(word)) continue;
            if (liveRequested && word.matches("(19|20)\\d{2}")) continue; // año del concierto
            unexpectedNumbers++;
        }
        points -= Math.min(30, unexpectedNumbers * 15L);
        points -= Math.min(30, extraWords * 12L);

        // La duración cercana afina el empate entre dos buenas opciones.
        if (delta >= 0) points += Math.max(0, 6.0 - delta / 1000.0) - Math.min(24, delta / 3000.0);
        // Catálogo de canciones: distribuidora oficial, no una subida de un fan.
        if (fromMusicCatalog) points += 5;
        String requestedAlbum = normalize(wantedAlbum);
        String candidateAlbum = normalize(foundAlbum);
        if (!requestedAlbum.isEmpty()) {
            if (candidateAlbum.isEmpty()) {
                // Un video público puede no indicar el álbum; la coincidencia fuerte de
                // título, artista y duración debe seguir siendo reproducible.
                points -= 8.0;
            } else {
                double albumCoverage = ratio(words(requestedAlbum), words(candidateAlbum));
                // El álbum correcto desambigua grabaciones; otro lanzamiento o la ausencia
                // de datos se rechaza en vez de sonar como si fuera la pista pedida.
                points += albumCoverage >= 0.70 ? 32.0 * albumCoverage : -60.0;
            }
        }
        return points;
    }

    static boolean accepts(double points) { return points >= ACCEPT_THRESHOLD; }

    /**
     * «live» / «acoustic» si el nombre del álbum declara esa variante sin ambigüedad.
     * Solo marcadores fuertes: «Viva la Vida» o «Tour» no convierten un álbum de estudio en directo.
     */
    static String albumVariant(String album) {
        String normalized = normalize(album);
        if (normalized.isEmpty()) return "";
        if (LIVE_ALBUM.matcher(normalized).find()) return "live";
        if (ACOUSTIC_ALBUM.matcher(normalized).find()) return "acoustic";
        return "";
    }
    // «… (En Vivo)», «Live at …», «… Live»: no «Live Your Life» ni «Viva la Vida».
    private static final java.util.regex.Pattern LIVE_ALBUM = java.util.regex.Pattern.compile(
            "(^| )en (vivo|directo|concierto)( |$)|(^| )in concert( |$)| live$"
                    + "|(^| )live (at|in|from|desde|en|on)( |$)|(^| )(concierto|concert) en vivo( |$)");
    private static final java.util.regex.Pattern ACOUSTIC_ALBUM = java.util.regex.Pattern.compile(
            "(^| )unplugged( |$)|(^| )(acustico|acustica)( |$)| acoustic$|(^| )acoustic (sessions?|version)( |$)");

    /** Relleno típico de títulos de YouTube que no cambia la canción. */
    private static final Set<String> TITLE_NOISE = new HashSet<>(Arrays.asList(
            "official", "oficial", "video", "videoclip", "clip", "audio", "music", "musical", "musica",
            "lyric", "lyrics", "letra", "visualizer", "visualiser", "hd", "hq", "4k", "1080p", "720p",
            "mv", "m", "v", "topic", "vevo", "full", "song", "cancion", "remaster", "remastered", "remasterizado",
            "feat", "ft", "featuring", "prod", "by", "the", "el", "la", "los", "las", "a", "y", "and", "x",
            "explicit", "clean", "version", "original", "single", "new", "nuevo", "estreno", "premiere"));

    /**
     * Palabras del nombre de la canción del video que nadie pidió. Se quita lo que va entre
     * «(...)» y «[...]» (variantes, ya evaluadas aparte), lo que sigue a «feat.»/«ft.», y de
     * las partes separadas por « - », « | » o « – » se queda la que más se parece al título
     * pedido (las otras suelen ser el artista o el sello). Los números no cuentan aquí.
     */
    static int extraSongWords(String wantedTitle, String foundTitle, Set<String> wantedWords, Set<String> wantedArtistWords) {
        String text = foundTitle == null ? "" : foundTitle.replaceAll("\\([^)]*\\)|\\[[^\\]]*\\]", " ");
        Set<String> wantedCore = words(normalize(coreTitle(wantedTitle)));
        String best = ""; double bestCoverage = -1;
        for (String part : text.split("\\s+[-–—|]\\s+|\\s*[|｜]\\s*")) {
            String normalizedPart = normalize(part);
            double partCoverage = ratio(wantedCore, words(normalizedPart));
            if (partCoverage > bestCoverage) { bestCoverage = partCoverage; best = normalizedPart; }
        }
        int extra = 0;
        for (String word : best.split(" +")) {
            if (word.isEmpty()) continue;
            if (word.equals("feat") || word.equals("ft") || word.equals("featuring") || word.equals("prod")) break;
            if (word.matches("\\d+") || TITLE_NOISE.contains(word) || VERSION_WORDS.contains(word)
                    || wantedWords.contains(word) || wantedArtistWords.contains(word)) continue;
            extra++;
        }
        return extra;
    }

    /** ¿El candidato pega un número no pedido justo tras el título base? («Tengo Ganas 2.0»). */
    static boolean hasUnrequestedNumberAfterCore(String wantedTitle, String foundTitle, Set<String> wantedWords) {
        String core = normalize(coreTitle(wantedTitle));
        if (core.isEmpty()) return false;
        String[] tokens = normalize(foundTitle).split(" +");
        String[] coreTokens = core.split(" +");
        for (int start = 0; start + coreTokens.length < tokens.length; start++) {
            boolean match = true;
            for (int i = 0; i < coreTokens.length && match; i++) match = tokens[start + i].equals(coreTokens[i]);
            if (!match) continue;
            String next = tokens[start + coreTokens.length];
            if (next.matches("\\d{1,2}") && !wantedWords.contains(next)) return true;
        }
        return false;
    }

    private static boolean versionWordRequested(String candidateWord, Set<String> wantedWords) {
        if (wantedWords.contains(candidateWord)) return true;
        // YouTube often abbreviates "version" to "ver." in official release titles.
        if ((candidateWord.equals("ver") || candidateWord.equals("version"))
                && (wantedWords.contains("ver") || wantedWords.contains("version"))) return true;
        // «En vivo» pedido en español acepta el «Live» en inglés (y viceversa).
        if (LIVE_WORDS.contains(candidateWord) && containsAny(wantedWords, LIVE_WORDS)) return true;
        return ACOUSTIC_WORDS.contains(candidateWord) && containsAny(wantedWords, ACOUSTIC_WORDS);
    }

    private static boolean containsAny(Set<String> words, Set<String> markers) {
        for (String marker : markers) if (words.contains(marker)) return true;
        return false;
    }

    /** Cobertura de palabras pedidas, contando sinónimos de variante entre idiomas. */
    private static double coverage(Set<String> wantedWords, Set<String> candidateWords) {
        if (wantedWords.isEmpty()) return 0;
        int matches = 0;
        for (String word : wantedWords) {
            if (candidateWords.contains(word)
                    || (LIVE_WORDS.contains(word) && containsAny(candidateWords, LIVE_WORDS))
                    || (ACOUSTIC_WORDS.contains(word) && containsAny(candidateWords, ACOUSTIC_WORDS))) matches++;
        }
        return matches / (double) wantedWords.size();
    }

    /** Título base: lo que va antes de «(...)», «[...]» o « - » (sufijos de versión/sala). */
    static String coreTitle(String title) {
        String text = title == null ? "" : title;
        int cut = text.length();
        int paren = text.indexOf('(');
        if (paren >= 0) cut = Math.min(cut, paren);
        int bracket = text.indexOf('[');
        if (bracket >= 0) cut = Math.min(cut, bracket);
        int dash = text.indexOf(" - ");
        if (dash >= 0) cut = Math.min(cut, dash);
        String core = text.substring(0, cut).trim();
        return core.isEmpty() ? text : core;
    }

    private static Set<String> words(String normalized) {
        if (normalized.isEmpty()) return new HashSet<>();
        return new HashSet<>(Arrays.asList(normalized.split(" +")));
    }
    private static double ratio(Set<String> wantedWords, Set<String> candidateWords) {
        if (wantedWords.isEmpty()) return 0;
        int matches = 0;
        for (String word : wantedWords) if (candidateWords.contains(word)) matches++;
        return matches / (double) wantedWords.size();
    }
    /** Sin acentos, minúsculas y solo letras/números separados por un espacio. */
    static String normalize(String text) {
        return Normalizer.normalize(text == null ? "" : text, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }
    private SongScorer() {}
}
