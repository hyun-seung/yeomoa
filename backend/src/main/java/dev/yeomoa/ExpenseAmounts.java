package dev.yeomoa;

import dev.yeomoa.expense.CurrencyLedger;
import java.math.BigDecimal;
import java.util.List;

final class ExpenseAmounts {
    private ExpenseAmounts() {}

    static final List<String> CURRENCIES = List.of("KRW", "JPY", "USD", "EUR", "VND", "THB", "TWD",
        "GBP", "CNY", "HKD", "SGD", "AUD", "CAD", "CHF", "NZD", "MYR", "PHP", "IDR", "INR", "MXN", "AED");

    static DomainFailure invalid(String message) {
        return new DomainFailure(400, "INVALID_EXPENSE", message);
    }

    static long parse(String currency, Object raw, boolean transfer) {
        int digits = CurrencyLedger.scale(currency);
        if (!(raw instanceof String s) || !s.matches("[0-9]{1,15}([.][0-9]{1,2})?"))
            throw invalid("금액은 숫자와 소수점만 사용해 주세요.");
        BigDecimal value = new BigDecimal(s);
        if (value.scale() > digits)
            throw invalid(digits == 0 ? "이 통화는 정수로 입력해 주세요." : "소수점 아래 두 자리까지 입력해 주세요.");
        long minor = value.movePointRight(digits).longValueExact();
        long max = transfer ? CurrencyLedger.MAX_TRANSFER : 99_999_999_999_999L;
        if (minor < 1 || minor > max)
            throw invalid("0보다 크고 " + BigDecimal.valueOf(max, digits).toPlainString() + " " + currency + " 이하로 입력해 주세요.");
        return minor;
    }
}
