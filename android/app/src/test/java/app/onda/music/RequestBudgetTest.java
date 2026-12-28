package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RequestBudgetTest {
    @Test public void backgroundYoutubeRequestsStayFarBelowWhatYoutubeTreatsAsABot() {
        // yt-dlp: ~300 videos por hora y por IP sin sesión. Todo lo adelantado junto queda en la mitad o menos.
        assertTrue(SongResolver.BACKGROUND_LINKS_PER_HOUR + SongResolver.BACKGROUND_SEARCHES_PER_HOUR <= 150);
        // Y el tope de verdad corta: pidiendo 20 por minuto durante una hora, pasan solo las de la hora.
        int taken = 0;
        for (int minute = 0; minute < 60; minute++)
            for (int i = 0; i < 20; i++) if (SongResolver.backgroundBudget.tryTake(minute * RequestBudget.MINUTE_MS + i)) taken++;
        assertEquals(SongResolver.BACKGROUND_LINKS_PER_HOUR, taken);
    }
    @Test public void aBlockSilencesBackgroundWorkForThreeMinutes() {
        assertEquals(3L * 60_000L, SongResolver.BLOCKED_BACKOFF_MS);
    }
    @Test public void theRetryWithANewIdentityRespectsTheIdentityBudget() {
        RequestBudget saved = SongResolver.identityRetries, changes = YoutubeExtractor.identityChanges;
        try {
            SongResolver.identityRetries = new RequestBudget(1, 6);
            YoutubeExtractor.identityChanges = new RequestBudget(4, 20);
            assertTrue(SongResolver.retryWithNewIdentity(5_000_000L));
            assertFalse("sin cambios disponibles, se frena sin reintentar", SongResolver.retryWithNewIdentity(5_000_010L));
            for (int i = 0; i < 4; i++) assertTrue("el reintento no gasta el tope de la comprobación de cortes", YoutubeExtractor.identityChanges.tryTake(5_000_020L + i));
        } finally {
            SongResolver.identityRetries = saved;
            YoutubeExtractor.identityChanges = changes;
        }
    }
    @Test public void aBurstStopsAtTheLimitPerMinuteAndResumesAfterIt() {
        RequestBudget budget = new RequestBudget(3, 100);
        long now = 1_000_000L;
        assertTrue(budget.tryTake(now));
        assertTrue(budget.tryTake(now + 10));
        assertTrue(budget.tryTake(now + 20));
        assertFalse("la cuarta en el mismo minuto no sale", budget.tryTake(now + 30));
        assertTrue("pasado el minuto, sí", budget.tryTake(now + RequestBudget.MINUTE_MS));
    }

    @Test public void theHourlyLimitHoldsEvenWhenEachMinuteIsCalm() {
        RequestBudget budget = new RequestBudget(10, 5);
        long now = 0L;
        for (int i = 0; i < 5; i++) assertTrue(budget.tryTake(now + i * RequestBudget.MINUTE_MS));
        assertFalse(budget.tryTake(now + 10 * RequestBudget.MINUTE_MS));
        assertTrue("la primera ya salió de la hora", budget.tryTake(now + RequestBudget.HOUR_MS));
    }

    @Test public void aRefusedRequestDoesNotUseUpTheBudget() {
        RequestBudget budget = new RequestBudget(1, 100);
        assertTrue(budget.tryTake(0));
        for (int i = 1; i < 50; i++) assertFalse(budget.tryTake(i * 1_000L));
        assertTrue(budget.tryTake(RequestBudget.MINUTE_MS));
    }
}
