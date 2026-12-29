package dev.yeomoa;

import dev.yeomoa.expense.CurrencyLedger;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ExpenseBoundaryTest {
    @Test void eachCurrencyPreservesItsSmallestUnitAndSeparateTransferLimit() {
        for (String currency : ExpenseAmounts.CURRENCIES) {
            boolean whole = List.of("KRW", "JPY", "VND").contains(currency);
            String smallest = whole ? "1" : "0.01";
            String maximum = whole ? "99999999999999" : "999999999999.99";
            String transfer = whole ? "999999999999999" : "9999999999999.99";
            assertEquals(1L, ExpenseAmounts.parse(currency, smallest, false));
            assertEquals(99_999_999_999_999L, ExpenseAmounts.parse(currency, maximum, false));
            assertEquals(CurrencyLedger.MAX_TRANSFER, ExpenseAmounts.parse(currency, transfer, true));
            assertThrows(DomainFailure.class, () -> ExpenseAmounts.parse(currency, transfer, false));
            for (String input : List.of("0", "-1", "1e3", "1,000", whole ? "1.0" : "0.001")) {
                assertThrows(DomainFailure.class, () -> ExpenseAmounts.parse(currency, input, false));
            }
        }
    }

    @Test void roundingConservesEveryUnitRegardlessOfInputOrderOrGroupSize() {
        for (int size : List.of(1, 2, 3, 7, 100)) {
            var weights = new LinkedHashMap<String, Integer>();
            for (int index = size; index > 0; index--) {
                weights.put("member-" + index, index % 2 == 0 ? 9999 : 1);
            }
            for (long total : List.of(1L, 2L, 101L, 99_999_999_999_999L)) {
                var shares = CurrencyLedger.weighted(total, weights);
                assertEquals(shares, CurrencyLedger.weighted(total, weights.reversed()));
                long denominator = weights.values().stream().mapToLong(Integer::longValue).sum();
                assertEquals(total, shares.values().stream().mapToLong(Long::longValue).sum());
                for (var member : weights.entrySet()) {
                    long product = total * member.getValue();
                    long part = shares.get(member.getKey());
                    assertTrue(part == product / denominator ||
                        (product % denominator != 0 && part == product / denominator + 1));
                }
                var equal = CurrencyLedger.split(total, weights.keySet());
                assertEquals(total, equal.values().stream().mapToLong(Long::longValue).sum());
            }
        }
    }

    @Test void partialSettlementAndMultipleTransfersAboveOneTransferLimitBalanceExactly() {
        var ledger = new CurrencyLedger("USD");
        long expense = 99_999_999_999_999L;
        for (int i = 0; i < 12; i++) {
            ledger.payment("payer", expense);
            ledger.share("guest", expense);
        }
        assertFalse(ledger.canTransfer("guest", "payer", CurrencyLedger.MAX_TRANSFER + 1));
        assertFalse(ledger.canTransfer("guest", "guest", 1));
        ledger.transfer("guest", "payer", 1);
        var suggestions = ledger.suggestions();
        assertEquals(2, suggestions.size());
        for (var payment : suggestions) {
            assertTrue(ledger.canTransfer(payment.senderId(), payment.recipientId(), payment.amount()));
            ledger.transfer(payment.senderId(), payment.recipientId(), payment.amount());
        }
        assertTrue(ledger.suggestions().isEmpty());
        assertTrue(ledger.balances().stream().allMatch(person -> person.net() == 0));
        assertEquals(expense * 12, ledger.total());
        assertFalse(ledger.canTransfer("guest", "payer", 1));
    }
}
