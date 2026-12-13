package app.onda.music;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Fuentes del autoplay nativo (misma regla que src/lib/radio-sources.ts):
 * Modo YouTube apagado → solo Spotify; encendido → 2 de Spotify por 1 de YouTube,
 * sin repetir la misma canción publicada en ambos lados.
 */
final class RadioSources {
    private RadioSources() {}

    /** Radio real de Spotify desde el backend, con la sesión cifrada del dispositivo. */
    static JSONArray spotifyRadio(String backend, String spotifyId, String sessionJson) throws IOException {
        Map<String, String> headers = new HashMap<>();
        if (sessionJson != null) {
            try {
                JSONObject session = new JSONObject(sessionJson);
                headers.put("x-sp-mode", session.optString("mode", ""));
                headers.put("x-sp-dc", session.optString("spDc", ""));
                headers.put("x-sp-key", session.optString("spKey", ""));
                String userId = session.optString("userId", "");
                if (!userId.isEmpty()) headers.put("x-sp-user", URLEncoder.encode(userId, StandardCharsets.UTF_8.name()));
            } catch (Exception ignored) { /* sin sesión: el backend decide */ }
        }
        JSONArray raw = SongResolver.json(backend + "/api/spotify/track-radio/" + URLEncoder.encode(spotifyId, StandardCharsets.UTF_8.name()), headers).optJSONArray("tracks");
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject track = toTrack(raw.optJSONObject(i));
            if (track != null) out.put(track);
        }
        return out;
    }

    /** SpTrack (Web API) → Track de la app, como toTrack() en src/lib/types.ts. */
    static JSONObject toTrack(JSONObject sp) {
        if (sp == null || sp.optString("id").isEmpty() || sp.optString("name").isEmpty()) return null;
        try {
            JSONObject track = new JSONObject();
            String id = sp.optString("id");
            track.put("key", id);
            track.put("spotifyId", id);
            track.put("uri", sp.optString("uri", "spotify:track:" + id));
            track.put("title", sp.optString("name"));
            JSONArray artists = new JSONArray();
            JSONArray rawArtists = sp.optJSONArray("artists");
            for (int i = 0; rawArtists != null && i < rawArtists.length(); i++) {
                JSONObject artist = rawArtists.optJSONObject(i);
                if (artist == null) continue;
                artists.put(new JSONObject().put("id", artist.optString("id", "").isEmpty() ? JSONObject.NULL : artist.optString("id")).put("name", artist.optString("name")));
            }
            track.put("artists", artists);
            JSONObject album = sp.optJSONObject("album");
            Object image = JSONObject.NULL;
            if (album != null) {
                track.put("album", new JSONObject().put("id", album.optString("id", "").isEmpty() ? JSONObject.NULL : album.optString("id")).put("name", album.optString("name")));
                JSONArray images = album.optJSONArray("images");
                if (images != null && images.length() > 0) {
                    // Tamaño medio (~300 px), como pickImage(…, "md").
                    JSONObject best = images.optJSONObject(Math.min(1, images.length() - 1));
                    if (best != null && !best.optString("url").isEmpty()) image = best.optString("url");
                }
            } else track.put("album", JSONObject.NULL);
            track.put("image", image);
            track.put("durationMs", sp.optLong("duration_ms", 0));
            track.put("explicit", sp.optBoolean("explicit", false));
            return track;
        } catch (Exception error) { return null; }
    }

    static boolean isYouTubeOnly(JSONObject track) {
        return "youtube".equals(track.optString("source")) || (track.optString("uri").isEmpty() && !track.optString("videoId").isEmpty());
    }

    static String songIdentity(JSONObject track) {
        String title = normalize(track.optString("title"))
                .replaceAll("\\s*[(\\[].*?[)\\]]\\s*", " ")
                .replaceAll("\\s+-\\s+.*$", "")
                .replaceAll("\\s+(feat|ft|featuring|with|con)\\.?\\s+.*$", "")
                .replaceAll("[^a-z0-9ñ ]+", " ").replaceAll("\\s+", " ").trim();
        String artist = normalize(SongResolver.artist(track)).replaceAll("\\s+-\\s+topic$", "").replaceAll("[^a-z0-9ñ]+", " ").trim();
        return title + "|" + artist;
    }

    private static String normalize(String value) {
        String lower = value == null ? "" : value.toLowerCase(Locale.ROOT);
        return Normalizer.normalize(lower, Normalizer.Form.NFD).replaceAll("[\u0300-\u036f]", "");
    }

    static JSONArray merge(JSONArray spotify, JSONArray youtube, boolean youtubeMode, List<JSONObject> queue) {
        Set<String> keys = new HashSet<>();
        Set<String> songs = new HashSet<>();
        for (JSONObject track : queue) { keys.add(track.optString("key")); songs.add(songIdentity(track)); }
        JSONArray out = new JSONArray();
        java.util.List<JSONObject> sp = new java.util.ArrayList<>();
        for (int i = 0; spotify != null && i < spotify.length(); i++) {
            JSONObject track = spotify.optJSONObject(i);
            if (track != null && !isYouTubeOnly(track)) sp.add(track);
        }
        java.util.List<JSONObject> yt = new java.util.ArrayList<>();
        if (youtubeMode) {
            Set<String> spotifySongs = new HashSet<>();
            for (JSONObject track : sp) spotifySongs.add(songIdentity(track));
            for (int i = 0; youtube != null && i < youtube.length(); i++) {
                JSONObject track = youtube.optJSONObject(i);
                if (track != null && !spotifySongs.contains(songIdentity(track))) yt.add(track);
            }
        }
        int s = 0, y = 0;
        while (s < sp.size() || y < yt.size()) {
            for (int i = 0; i < 2 && s < sp.size(); i++) take(sp.get(s++), keys, songs, out);
            if (y < yt.size()) take(yt.get(y++), keys, songs, out);
        }
        return out;
    }

    private static void take(JSONObject track, Set<String> keys, Set<String> songs, JSONArray out) {
        String key = track.optString("key");
        String song = songIdentity(track);
        if (key.isEmpty() || keys.contains(key) || songs.contains(song)) return;
        keys.add(key); songs.add(song); out.put(track);
    }
}
