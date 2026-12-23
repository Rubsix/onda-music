package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class ChatAlertsTest {
    private static JSONObject friend(String id, String name, int unread, String from, long at, String kind, String text) throws Exception {
        JSONObject last = new JSONObject().put("id", "m" + at).put("from", from).put("at", at).put("kind", kind).put("text", text);
        if ("track".equals(kind)) last.put("track", new JSONObject().put("title", "Tití Me Preguntó"));
        return new JSONObject().put("id", id).put("name", name).put("unread", unread).put("last", last);
    }

    private static JSONObject inbox(JSONObject... friends) throws Exception {
        JSONArray list = new JSONArray();
        for (JSONObject f : friends) list.put(f);
        return new JSONObject().put("me", new JSONObject().put("id", "yo")).put("friends", list);
    }

    @Test public void onlyNewUnreadMessagesFromFriends() throws Exception {
        JSONObject box = inbox(
                friend("ana", "Ana", 2, "ana", 5_000, "text", "¿Vienes?"),
                friend("leo", "Leo", 0, "leo", 6_000, "text", "ya leído"),
                friend("eva", "Eva", 1, "yo", 7_000, "text", "lo último es mío"),
                friend("bob", "Bob", 1, "bob", 500, "text", "anterior a activar"));
        List<ChatAlerts.Alert> alerts = ChatAlerts.pending(box, new HashMap<>(), 1_000);
        assertEquals(1, alerts.size());
        assertEquals("ana", alerts.get(0).friendId);
        assertEquals("¿Vienes?", alerts.get(0).text);
        assertEquals(2, alerts.get(0).unread);
    }

    @Test public void eachMessageIsAnnouncedOnce() throws Exception {
        JSONObject box = inbox(friend("ana", "Ana", 1, "ana", 5_000, "text", "hola"));
        Map<String, Long> notified = new HashMap<>();
        notified.put("ana", 5_000L);
        assertTrue(ChatAlerts.pending(box, notified, 0).isEmpty());
    }

    @Test public void describesSongsAndJams() throws Exception {
        assertEquals("Te envió «Tití Me Preguntó»", ChatAlerts.describe(friend("a", "A", 1, "a", 1, "track", "").getJSONObject("last")));
        assertEquals("Te invitó a su Jam: ven", ChatAlerts.describe(friend("a", "A", 1, "a", 1, "jam", "ven").getJSONObject("last")));
    }
}
