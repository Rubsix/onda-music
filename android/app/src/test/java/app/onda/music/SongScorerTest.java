package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Reglas del emparejamiento canción↔video: se validan en JVM dentro del CI. */
public class SongScorerTest {

    @Test
    public void durationHardRejectsUnrelatedContent() {
        // El reporte real: un podcast (~40 min) emparejado con un tema urbano (~3 min).
        // Con las reglas viejas el ejemplo podía colar con tokens afortunados; ahora la
        // duración lo descarta aunque título y canal coincidan perfectamente.
        double points = SongScorer.score(
                "Episodio 42: historias de barrio", "La Cotorrisa", 2_400_000,
                "Episodio 42 historias de barrio especial reggaeton", "La Cotorrisa", 190_000);
        assertEquals("la diferencia de duración debe descartar la coincidencia", 0.0, points, 0.0001);
        assertFalse(SongScorer.accepts(points));
    }

    @Test
    public void studioBeatsLiveVersion() {
        double studio = SongScorer.score(
                "Todo de Ti", "Rauw Alejandro", 175_000,
                "Rauw Alejandro - Todo De Ti (Official Video)", "RauwAlejandroVEVO", 176_000);
        double live = SongScorer.score(
                "Todo de Ti", "Rauw Alejandro", 175_000,
                "Todo De Ti EN VIVO concierto 2024", "fanpage", 174_000);
        assertTrue(SongScorer.accepts(studio));
        assertTrue("la versión oficial debe ganar al en-vivo", studio > live);
        assertFalse("un en-vivo no pedido se rechaza", SongScorer.accepts(live));
    }

    @Test
    public void featuredArtistsAndAlbumSuffixDoNotRejectTheMatchingCoreTitle() {
        String title = "Flower In A Hurricane (feat. Tame Impala, SZA, King Gizzard & the Lizard Wizard) [From GTA VI: Original Score]";
        double points = SongScorer.score(title, "Justice", 0,
                "Flower In A Hurricane", "Justice - Topic", 0, true,
                "From GTA VI: Original Score", "");
        assertTrue("los créditos y el sufijo del álbum no deben esconder el audio correcto",
                SongScorer.accepts(points));
    }

    @Test
    public void unwantedVariantsAreRejected() {
        String title = "Intentions";
        String artist = "Justin Bieber";
        long expected = 213_000;
        double studio = SongScorer.score(title, artist, expected,
                "Justin Bieber Intentions ft Quavo", "justinbiebervevo", 214_000);
        double slowed = SongScorer.score(title, artist, expected,
                "Intentions slowed reverb", "sleep edits", 250_000);
        double cover = SongScorer.score(title, artist, expected,
                "Intentions cover acoustic guitar", "covers y mas", 210_000);
        double karaoke = SongScorer.score(title, artist, expected,
                "Intentions karaoke instrumental", "karaoke channel", 212_000);
        assertTrue(SongScorer.accepts(studio));
        assertTrue(studio > slowed && studio > cover && studio > karaoke);
        assertFalse(SongScorer.accepts(slowed));
        assertFalse(SongScorer.accepts(cover));
        assertFalse(SongScorer.accepts(karaoke));
    }

    @Test
    public void requestedVersionIsNotPenalized() {
        // Si la pista SÍ pide el en-vivo, ese candidato no recibe penalización.
        double points = SongScorer.score(
                "Todo de Ti (En Vivo)", "Rauw Alejandro", 171_000,
                "Rauw Alejandro Todo De Ti EN VIVO 2024", "RauwAlejandroVEVO", 172_000);
        assertTrue("la versión pedida debe aceptarse", SongScorer.accepts(points));
    }

    @Test
    public void nearDurationOnlyAdjusts() {
        double exact = SongScorer.score("Un Verano Sin Ti", "Bad Bunny", 215_000,
                "Bad Bunny Un Verano Sin Ti audio", "bad bunny", 215_000);
        double close = SongScorer.score("Un Verano Sin Ti", "Bad Bunny", 215_000,
                "Bad Bunny Un Verano Sin Ti audio", "bad bunny", 227_000);
        assertTrue(SongScorer.accepts(close));
        assertTrue("la duración exacta desempata", exact > close);
    }

    @Test
    public void searchForVersionPicksOriginalNotLive() {
        // El elegido es el audio oficial, no un en vivo del mismo título y artista.
        double official = SongScorer.score("Flowers", "Miley Cyrus", 200_000,
                "Miley Cyrus - Flowers", "Miley Cyrus", 201_000);
        double liveSimilar = SongScorer.score("Flowers", "Miley Cyrus", 200_000,
                "Miley Cyrus - Flowers (Live in Studio)", "Miley Cyrus", 230_000);
        double liveLong = SongScorer.score("Flowers", "Miley Cyrus", 200_000,
                "Miley Cyrus - Flowers (Live from Arena Tour)", "Miley Cyrus", 290_000);
        assertTrue(SongScorer.accepts(official));
        assertTrue(official > liveSimilar);   // la versión viva queda por debajo
        assertTrue(liveLong == 0);            // duración imposible → descarte duro
    }

    @Test
    public void musicCatalogBonusPrefersOfficialSong() {
        // A igualdad de texto, el candidato del catálogo YT Music debe ganar y aprobar.
        double catalog = SongScorer.score("Antes de Ti", "Mon Laferte", 235_000,
                "Antes de Ti", "Mon Laferte", 236_000, true);
        double fanUpload = SongScorer.score("Antes de Ti", "Mon Laferte", 235_000,
                "Antes de Ti", "UserUploads2023", 236_000, false);
        assertTrue(catalog > fanUpload);
        assertEquals(5.0, catalog - SongScorer.score("Antes de Ti", "Mon Laferte", 235_000,
                "Antes de Ti", "Mon Laferte", 236_000, false), 0.001);
    }

    @Test
    public void btsRunRejectsJapaneseVersionUnlessRequested() {
        double koreanOriginal = SongScorer.score("Run", "BTS", 207_000,
                "BTS (방탄소년단) - RUN", "BTS - Topic", 206_000, true);
        double japanese = SongScorer.score("Run", "BTS", 207_000,
                "BTS (방탄소년단) - RUN (Japanese ver.)", "BTS - Topic", 206_000, true);
        double requestedJapanese = SongScorer.score("Run (Japanese version)", "BTS", 207_000,
                "BTS (방탄소년단) - RUN (Japanese ver.)", "BTS - Topic", 206_000, true);
        assertTrue("el tema coreano de BTS debe aceptarse", SongScorer.accepts(koreanOriginal));
        assertEquals("no debe elegir la versión japonesa para una búsqueda sin variante", 0.0, japanese, 0.0001);
        assertTrue("la versión japonesa sí se acepta cuando se pide", SongScorer.accepts(requestedJapanese));
    }

    @Test
    public void liveRequestAcceptsEnglishLiveAndNeverTheStudioVersion() {
        // Caso real: «Tengo Ganas» de Andrés Cepeda tiene clásica, 2.0 y en vivo.
        double liveEnglish = SongScorer.score("Tengo Ganas (En Vivo)", "Andrés Cepeda", 260_000,
                "Andrés Cepeda - Tengo Ganas (Live)", "Andrés Cepeda", 262_000);
        double studio20 = SongScorer.score("Tengo Ganas (En Vivo)", "Andrés Cepeda", 260_000,
                "Andrés Cepeda - Tengo Ganas 2.0 (Video Oficial)", "Andrés Cepeda", 258_000);
        assertTrue("el en-vivo en inglés es la variante pedida", SongScorer.accepts(liveEnglish));
        assertEquals("pedir el en-vivo nunca debe sonar como la 2.0", 0.0, studio20, 0.0001);
    }

    @Test
    public void liveAlbumRequestsTheLiveRecordingEvenWithAPlainTitle() {
        // Spotify titula «Tengo Ganas» y deja «En Vivo» solo en el álbum: antes sonaba la 2.0.
        String album = "Tengo Ganas (En Vivo Desde El Campín)";
        double v2 = SongScorer.score("Tengo Ganas", "Andrés Cepeda, Maluma", 205_000,
                "Andrés Cepeda, Maluma - Tengo Ganas 2.0 - Video Oficial", "Andrés Cepeda y Maluma", 167_000,
                false, album, "");
        double studio = SongScorer.score("Tengo Ganas", "Andrés Cepeda, Maluma", 205_000,
                "Andrés Cepeda - Tengo Ganas (Audio Oficial)", "Andrés Cepeda", 190_000, false, album, "");
        double live = SongScorer.score("Tengo Ganas", "Andrés Cepeda, Maluma", 205_000,
                "Andrés Cepeda ft. Maluma - Tengo Ganas (En Vivo desde El Campín 2025)", "Javier Macías", 205_000,
                false, album, "");
        assertEquals(0.0, v2, 0.0001);
        assertEquals(0.0, studio, 0.0001);
        assertTrue("el en-vivo con año de concierto se acepta", SongScorer.accepts(live));
    }

    @Test
    public void albumVariantOnlyTrustsClearMarkers() {
        assertEquals("live", SongScorer.albumVariant("Lo Mejor Que Hay En Mi Vida (En Vivo)"));
        assertEquals("live", SongScorer.albumVariant("Live at Wembley"));
        assertEquals("acoustic", SongScorer.albumVariant("MTV Unplugged"));
        assertEquals("", SongScorer.albumVariant("Live Your Life"));
        assertEquals("", SongScorer.albumVariant("Viva la Vida or Death and All His Friends"));
        assertEquals("", SongScorer.albumVariant("El Carpintero"));
    }

    @Test
    public void numberGluedToTheTitleIsAnotherRecording() {
        double v2 = SongScorer.score("Tengo Ganas", "Andrés Cepeda", 160_000,
                "Andrés Cepeda, Maluma - Tengo Ganas 2.0 - Video Oficial", "Andrés Cepeda y Maluma", 167_000);
        assertEquals("«Tengo Ganas 2.0» nunca sustituye a la pedida sin número", 0.0, v2, 0.0001);
        double remaster = SongScorer.score("Tengo Ganas", "Andrés Cepeda", 155_000,
                "Andrés Cepeda - Tengo Ganas (Remasterizado 2019)", "Andrés Cepeda", 155_000);
        assertTrue("un año fuera del título base no es rechazo duro", remaster > 0);
    }

    @Test
    public void classicRequestOutranksTheNumericRerecording() {
        double original = SongScorer.score("Tengo Ganas", "Andrés Cepeda", 237_000,
                "Andrés Cepeda - Tengo Ganas", "Andrés Cepeda - Topic", 238_000, true);
        double v2 = SongScorer.score("Tengo Ganas", "Andrés Cepeda", 237_000,
                "Tengo Ganas 2.0", "Andrés Cepeda - Topic", 233_000, true);
        assertTrue(SongScorer.accepts(original));
        assertTrue("la clásica debe ganarle a la regrabación 2.0", original > v2);
    }

    @Test
    public void numericVersionRequestRequiresTheNumbers() {
        double v2 = SongScorer.score("Tengo Ganas 2.0", "Andrés Cepeda", 232_000,
                "Andrés Cepeda - Tengo Ganas 2.0", "Andrés Cepeda", 233_000);
        double original = SongScorer.score("Tengo Ganas 2.0", "Andrés Cepeda", 232_000,
                "Andrés Cepeda - Tengo Ganas", "Andrés Cepeda", 237_000);
        assertTrue("pedir la 2.0 acepta la 2.0", SongScorer.accepts(v2));
        assertEquals("pedir la 2.0 no puede sonar como la clásica", 0.0, original, 0.0001);
    }

    @Test
    public void longLiveSuffixStillFindsTheLiveRecording() {
        // El sufijo de sala/gira de Spotify no debe impedir encontrar el en-vivo real.
        double live = SongScorer.score("Tengo Ganas - En Vivo Desde El Teatro Metropolitano", "Andrés Cepeda", 265_000,
                "Tengo Ganas (En Vivo)", "Andrés Cepeda", 263_000);
        assertTrue("la grabación en vivo con sufijo largo debe aceptarse", SongScorer.accepts(live));
    }

    @Test
    public void youtubeMusicBylineExtractsAlbumAfterArtistAndYear() {
        assertEquals("The Most Beautiful Moment in Life Pt. 2",
                NativeYoutube.albumFromMusicByline("BTS • 2015 • The Most Beautiful Moment in Life Pt. 2 • 3:56"));
    }

    @Test
    public void matchingSpotifyAlbumWinsButMissingAlbumDoesNotBlockPlayback() {
        String album = "The Most Beautiful Moment in Life Pt. 2";
        double matchingAlbum = SongScorer.score("Run", "BTS", 236_000,
                "BTS (방탄소년단) - RUN", "BTS - Topic", 236_000,
                true, album, album);
        double otherRelease = SongScorer.score("Run", "BTS", 236_000,
                "BTS (방탄소년단) - RUN", "BTS - Topic", 236_000,
                true, album, "Youth");
        double unverifiedRelease = SongScorer.score("Run", "BTS", 236_000,
                "BTS (방탄소년단) - RUN", "BTS - Topic", 236_000,
                false, album, "");
        assertTrue("el álbum de Spotify debe distinguir las dos grabaciones con el mismo nombre",
                matchingAlbum > otherRelease + 50);
        assertTrue(SongScorer.accepts(matchingAlbum));
        assertFalse("no reproducir otra edición con álbum distinto", SongScorer.accepts(otherRelease));
        assertTrue("un video sin metadatos de álbum sigue siendo válido si título, artista y duración coinciden",
                SongScorer.accepts(unverifiedRelease));
        assertTrue("el álbum exacto debe seguir puntuando por encima del álbum desconocido",
                matchingAlbum > unverifiedRelease);
    }

    @Test
    public void oneWordTitleRequiresTheRequestedArtistToAvoidWrongInevitable() {
        double shakira = SongScorer.score("Inevitable", "Shakira", 205_000,
                "Shakira - Inevitable", "Shakira - Topic", 204_000, true);
        double wrongArtist = SongScorer.score("Inevitable", "Shakira", 205_000,
                "Inevitable (Official Audio)", "Maluma - Topic", 204_000, true);
        assertTrue("la versión de la artista pedida debe aceptarse", SongScorer.accepts(shakira));
        assertEquals("el título común no debe ganar si el artista no coincide", 0.0, wrongArtist, 0.0001);
    }

    @Test
    public void officialChannelBreaksTies() {
        double random = SongScorer.score("al borde", "kali uchis", 190_000,
                "al borde", "random uploads", 191_000);
        double official = SongScorer.score("al borde", "kali uchis", 190_000,
                "al borde official audio", "kali uchis", 191_000);
        assertTrue("el canal con el artista suma confianza", official > random);
    }

    @Test
    public void emptyOrGarbageNeverPasses() {
        assertEquals(0.0, SongScorer.score("", "artista", 1000, "algo", "canal", 1000), 0.0001);
        assertEquals(0.0, SongScorer.score("tema", "artista", 1000, null, null, 0), 0.0001);
        assertFalse(SongScorer.accepts(
                SongScorer.score("titulo raro", "yo", 0, "contenido sin relación", "otro", 0)));
    }

    @Test
    public void normalizationHandlesAccentsAndPunctuation() {
        assertEquals("mas alla de la luna 3 30am", SongScorer.normalize(" Más Allá, de la Lúna 3:30AM "));
    }

    @Test
    public void anotherSongOfTheSameArtistIsRejected() {
        // «Tengo Ganas» no puede sonar como «Tengo Ganas De Ti» del mismo artista.
        double other = SongScorer.score("Tengo Ganas", "Andrés Cepeda", 215_000,
                "Andrés Cepeda - Tengo Ganas De Ti (Video Oficial)", "Andrés Cepeda", 222_000);
        assertFalse("otra canción del mismo artista", SongScorer.accepts(other));
        double talk = SongScorer.score("Talk", "Coldplay", 311_000,
                "Talk Is Cheap", "Coldplay - Topic", 300_000, true);
        assertFalse(SongScorer.accepts(talk));
    }

    @Test
    public void anotherSongOfASelfTitledAlbumIsRejected() {
        // El álbum viaja en el canal: «Faith» no es «After Hours» por estar en ese disco.
        assertTrue(SongScorer.accepts(SongScorer.score("After Hours", "The Weeknd", 361_000,
                "After Hours", "The Weeknd • After Hours • 6:02", 362_000, true, "After Hours", "After Hours")));
        assertFalse(SongScorer.accepts(SongScorer.score("After Hours", "The Weeknd", 361_000,
                "Faith", "The Weeknd • After Hours • 4:44", 284_000, true, "After Hours", "After Hours")));
    }

    @Test
    public void officialTitlesWithArtistFeatAndNoiseStillMatch() {
        assertTrue(SongScorer.accepts(SongScorer.score("Despacito", "Luis Fonsi, Daddy Yankee", 229_000,
                "Luis Fonsi - Despacito ft. Daddy Yankee (Official Music Video)", "LuisFonsiVEVO", 282_000)));
        assertTrue(SongScorer.accepts(SongScorer.score("Talk", "Coldplay", 311_000,
                "Talk", "Coldplay - Topic", 311_000, true)));
        assertTrue(SongScorer.accepts(SongScorer.score("Hello", "Adele", 295_000,
                "Adele - Hello [Official Video] | HD", "Adele", 367_000)));
        assertTrue(SongScorer.accepts(SongScorer.score("Tengo Ganas", "Andrés Cepeda", 215_000,
                "Tengo Ganas (Audio Oficial)", "Andrés Cepeda", 216_000)));
    }

    @Test
    public void exactTitleBeatsLongerTitleWhenBothPass() {
        double exact = SongScorer.score("Me Gusta Mucho", "Artista", 200_000, "Me Gusta Mucho", "Artista - Topic", 200_000, true);
        double longer = SongScorer.score("Me Gusta Mucho", "Artista", 200_000, "Me Gusta Mucho Bailar", "Artista - Topic", 200_000, true);
        assertTrue(exact > longer);
        assertEquals(1, SongScorer.extraSongWords("Me Gusta Mucho", "Me Gusta Mucho Bailar",
                new java.util.HashSet<>(java.util.Arrays.asList("me", "gusta", "mucho", "artista")), new java.util.HashSet<>(java.util.Arrays.asList("artista"))));
    }
}
