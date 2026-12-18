package app.onda.music;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RequestBudgetTest {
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
