package dev.yeomoa;

import dev.yeomoa.expense.CurrencyLedger;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

final class ExpenseAmounts {
    private ExpenseAmounts() {}

    static final List<String> CURRENCIES = List.of("KRW", "JPY", "USD", "EUR", "VND", "THB", "TWD",
        "GBP", "CNY", "HKD", "SGD", "AUD", "CAD", "CHF", "NZD", "MYR", "PHP", "IDR", "INR", "MXN", "AED");

    static DomainFailure invalid(String message) {
        return new DomainFailure(400, "INVALID_EXPENSE", message);
    }

    record Split(String mode, Map<String,Long> shares, Map<String,Integer> weights) {}

    static Split allocate(String currency, long amount, Set<String> participants, Map<String,Object> input) {
        String mode = Input.choice(input.getOrDefault("splitMode","equal"), List.of("equal","weighted","exact"),
            "INVALID_EXPENSE", "분담 방식을 선택해 주세요.");
        if (mode.equals("equal")) {
            if (input.containsKey("splitValues")) throw invalid("균등 분담에는 개인별 입력값을 보낼 수 없어요.");
            return new Split(mode, CurrencyLedger.split(amount,participants), Map.of());
        }
        if (!(input.get("splitValues") instanceof Map<?,?> values) || !values.keySet().equals(participants))
            throw invalid("선택한 동행자마다 분담 값을 입력해 주세요.");
        if (mode.equals("weighted")) {
            var weights = new TreeMap<String,Integer>();
            for (String id : participants) {
                if (!(values.get(id) instanceof String s) || !s.matches("[1-9][0-9]{0,3}"))
                    throw invalid("비율은 1부터 9,999까지 정수로 입력해 주세요.");
                weights.put(id,Integer.parseInt(s));
            }
            return new Split(mode,CurrencyLedger.weighted(amount,weights),weights);
        }
        var shares = new TreeMap<String,Long>();
        for (String id : participants) shares.put(id,parse(currency,values.get(id),false));
        if (shares.values().stream().mapToLong(Long::longValue).sum() != amount)
            throw invalid("분담액 합계가 결제 금액과 일치해야 해요.");
        return new Split(mode,shares,Map.of());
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
