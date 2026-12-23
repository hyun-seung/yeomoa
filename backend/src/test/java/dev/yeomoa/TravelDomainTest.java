package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;

import dev.yeomoa.expense.CurrencyLedger;
import dev.yeomoa.itinerary.Plan;
import dev.yeomoa.reservation.ReservationDraft.LocalTime;
import dev.yeomoa.reservation.ReservationDraft.Price;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class TravelDomainTest {
    @Test void omittedDeadlineUsesLockedPairAndExplicitNullClearsIt() {
        var prior = new LocalTime("2028-02-20T12:00", "Asia/Seoul");
        var input = Input.map("title", "숙소", "type", "stay", "version", 3);
        var legacy = ReservationRequests.parse(input, true);
        assertEquals(prior, legacy.withPreviousDeadline(prior).cancellation().orElseThrow());
        input.put("cancelByLocal", null);
        assertEquals("PAIRED_TIME", assertThrows(DomainFailure.class, () -> ReservationRequests.parse(input, true)).code);
        input.put("cancelByZone", null);
        var clear = ReservationRequests.parse(input, true);
        assertEquals(new LocalTime(null, null), clear.withPreviousDeadline(prior).cancellation().orElseThrow());
    }

    @Test void reservationAmountPreservesOriginalPrecisionEvenWhenHistorySeesNoValueChange() {
        String amount = "12345678901234567890.1234000";
        var draft = ReservationRequests.parse(Map.of("title", "호텔", "type", "stay", "amount", amount, "currency", "USD"), false);
        assertEquals(amount, draft.price().amount());
        assertTrue(draft.price().sameValue(new Price("12345678901234567890.1234", "USD")));
        assertFalse(draft.price().sameValue(new Price(amount, "EUR")));
        assertFalse(draft.price().sameValue(new Price(null, null)));
    }

    @Test void repeatedClockTimeIsAllowedForPlansButNotForCancellation() {
        String zone = "America/New_York";
        ItineraryRequests.validateLocalTime("2027-11-07", "01:30", zone);
        assertEquals("INVALID_LOCAL_TIME", assertThrows(DomainFailure.class, () ->
            ItineraryRequests.validateLocalTime("2027-03-14", "02:30", zone)).code);
        var body = Input.map("title", "예약", "type", "stay", "cancelByLocal", "2027-11-07T01:30", "cancelByZone", zone);
        assertEquals("INVALID_LOCAL_TIME", assertThrows(DomainFailure.class, () -> ReservationRequests.parse(body, false)).code);
    }

    @Test void reorderRequiresExactlyTheExistingEntries() {
        var current = List.of("a", "b");
        var day = "2028-02-29";
        assertTrue(new Plan.DayOrder(day, List.of("b", "a"), 1).matchesEntries(current));
        assertTrue(new Plan.DayOrder(day, List.of(), 1).matchesEntries(List.of()));
        for (var invalid : List.of(List.of("a"), List.of("a", "a"), List.of("a", "c")))
            assertFalse(new Plan.DayOrder(day, invalid, 1).matchesEntries(current));
    }

    @Test void currenciesKeepExactUnitsAndRejectFractionalWon() {
        assertEquals(101, ExpenseAmounts.parse("USD", "1.01", false));
        assertEquals(1, ExpenseAmounts.parse("KRW", "1", false));
        assertEquals("0.01", new CurrencyLedger("USD").money(1));
        assertEquals("1", new CurrencyLedger("VND").money(1));
        assertThrows(DomainFailure.class, () -> ExpenseAmounts.parse("KRW", "1.00", false));
        assertThrows(DomainFailure.class, () -> ExpenseAmounts.parse("USD", "0.001", false));
    }

    @Test void smallestRemainderGoesToFirstMemberEvenWhenAnotherShareIsZero() {
        var people = Set.of("c", "a", "b");
        assertEquals(Map.of("a", 1L, "b", 1L, "c", 0L), CurrencyLedger.split(2, people));
        for (long amount = 1; amount <= 100; amount++) {
            var shares = CurrencyLedger.split(amount, people);
            assertEquals(List.of("a", "b", "c"), List.copyOf(shares.keySet()));
            assertEquals(amount, shares.values().stream().mapToLong(Long::longValue).sum());
        }
    }

    @Test void partialTransferPreservesZeroSumAndDoesNotChangeAnotherCurrency() {
        var won = new CurrencyLedger("KRW");
        won.payment("b", 3001);
        CurrencyLedger.split(3001, Set.of("a", "b")).forEach(won::share);
        var before = won.balances();
        var expected = List.of(new CurrencyLedger.Transfer("a", "b", 1501));
        assertEquals(expected, won.suggestions());

        var ledger = new CurrencyLedger("USD");
        ledger.payment("a", 101);
        CurrencyLedger.split(101, Set.of("b", "a")).forEach(ledger::share);
        assertTrue(ledger.canTransfer("b", "a", 50));
        assertFalse(ledger.canTransfer("b", "a", 51));
        assertFalse(ledger.canTransfer("other", "a", 1));
        ledger.transfer("b", "a", 30);
        assertEquals(2, ledger.balances().size());
        assertEquals(0, ledger.balances().stream().mapToLong(CurrencyLedger.Balance::net).sum());
        assertEquals(List.of(new CurrencyLedger.Transfer("b", "a", 20)), ledger.suggestions());
        assertEquals(3001, won.total());
        assertEquals(before, won.balances());
        assertEquals(expected, won.suggestions());
    }

    @Test void suggestedTransfersRespectPerTransferCeilingWithoutLosingRemainder() {
        var ledger = new CurrencyLedger("JPY");
        long max = CurrencyLedger.MAX_TRANSFER;
        ledger.payment("a", max + 1);
        ledger.share("b", max + 1);
        assertFalse(ledger.canTransfer("b", "a", max + 1));
        assertEquals(List.of(new CurrencyLedger.Transfer("b", "a", max),
            new CurrencyLedger.Transfer("b", "a", 1)), ledger.suggestions());
    }
}
