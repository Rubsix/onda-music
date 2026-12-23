package app.onda.music;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Qué mensajes del chat merecen un aviso (sin dependencias de Android, para las pruebas).
 * Se avisa una vez por mensaje: de un amigo, sin leer, posterior al último aviso de esa
 * conversación y posterior a cuando se activaron los avisos (no se avisa de lo viejo).
 */
final class ChatAlerts {
    private ChatAlerts() {}

    static final class Alert {
        final String friendId, friendName, text;
        final long at;
        final int unread;
        Alert(String friendId, String friendName, String text, long at, int unread) {
            this.friendId = friendId; this.friendName = friendName; this.text = text; this.at = at; this.unread = unread;
        }
    }

    static List<Alert> pending(JSONObject inbox, Map<String, Long> notifiedAt, long enabledAt) {
        List<Alert> out = new ArrayList<>();
        if (inbox == null) return out;
        JSONObject me = inbox.optJSONObject("me");
        String myId = me == null ? "" : me.optString("id");
        JSONArray friends = inbox.optJSONArray("friends");
        if (friends == null) return out;
        for (int i = 0; i < friends.length(); i++) {
            JSONObject friend = friends.optJSONObject(i);
            if (friend == null) continue;
            int unread = friend.optInt("unread", 0);
            JSONObject last = friend.optJSONObject("last");
            if (unread <= 0 || last == null) continue;
            String id = friend.optString("id");
            if (id.isEmpty() || myId.equals(last.optString("from"))) continue;
            long at = last.optLong("at", 0);
            Long previous = notifiedAt.get(id);
            if (at <= enabledAt || (previous != null && at <= previous)) continue;
            out.add(new Alert(id, friend.optString("name", "Un amigo"), describe(last), at, unread));
        }
        return out;
    }

    /** Texto del aviso, como en la lista de mensajes de la app. */
    static String describe(JSONObject message) {
        String kind = message.optString("kind", "text");
        String text = message.optString("text", "").trim();
        if ("track".equals(kind)) {
            JSONObject track = message.optJSONObject("track");
            String title = track == null ? "" : track.optString("title", "");
            String base = title.isEmpty() ? "Te envió una canción" : "Te envió «" + title + "»";
            return text.isEmpty() ? base : base + ": " + text;
        }
        if ("jam".equals(kind)) return text.isEmpty() ? "Te invitó a su Jam" : "Te invitó a su Jam: " + text;
        return text.length() > 200 ? text.substring(0, 200) + "…" : text;
    }
}
