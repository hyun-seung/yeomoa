package dev.yeomoa.expense;

import java.math.BigDecimal;
import java.util.*;

/** One currency per ledger. All calculations use integer minor units. */
public final class CurrencyLedger {
    public static final long MAX_TRANSFER = 999_999_999_999_999L;

    public record Balance(String userId, long paid, long share, long sent, long received) {
        public long net() {
            return paid - share + sent - received;
        }
    }
    public record Transfer(String senderId, String recipientId, long amount) {}

    private final String currency;
    private final Map<String,Balance> people = new TreeMap<>();
    private long total;

    public CurrencyLedger(String currency) {
        this.currency = currency;
    }

    public static int scale(String currency) {
        return switch (currency) {
            case "KRW", "JPY", "VND" -> 0;
            default -> 2;
        };
    }

    public String currency() { return currency; }
    public long total() { return total; }
    public List<Balance> balances() { return List.copyOf(people.values()); }

    public String money(long minor) {
        return BigDecimal.valueOf(minor, scale(currency)).toPlainString();
    }

    // Stable member order assigns each leftover minor unit exactly once.
    public static Map<String,Long> split(long amount, Set<String> participants) {
        if (amount <= 0 || participants.isEmpty()) throw new IllegalArgumentException("Invalid expense split");
        long each = amount / participants.size();
        long remainder = amount % participants.size();
        var shares = new LinkedHashMap<String,Long>();
        for (String user : new TreeSet<>(participants)) {
            shares.put(user, each + (remainder > 0 ? 1 : 0));
            if (remainder > 0) remainder--;
        }
        return shares;
    }

    // Largest remainders receive leftover minor units. Break ties just like an equal split.
    public static Map<String,Long> weighted(long amount, Map<String,Integer> weights) {
        if (amount <= 0 || weights.isEmpty() || weights.values().stream().anyMatch(w -> w < 1))
            throw new IllegalArgumentException("Invalid expense weights");
        long totalWeight = weights.values().stream().mapToLong(Integer::longValue).sum();
        var shares = new TreeMap<String,Long>();
        var remainders = new HashMap<String,Long>();
        long left = amount;
        for (var entry : weights.entrySet()) {
            long product = Math.multiplyExact(amount, entry.getValue());
            long share = product / totalWeight;
            shares.put(entry.getKey(), share);
            remainders.put(entry.getKey(), product % totalWeight);
            left -= share;
        }
        var order = Comparator.<String>comparingLong(remainders::get).reversed().thenComparing(Comparator.naturalOrder());
        weights.keySet().stream().sorted(order).limit(left).forEach(id -> shares.merge(id, 1L, Long::sum));
        return shares;
    }

    private Balance balance(String user) {
        return people.getOrDefault(user, new Balance(user, 0, 0, 0, 0));
    }

    public void payment(String payer, long amount) {
        var b = balance(payer);
        total += amount;
        people.put(payer, new Balance(payer, b.paid() + amount, b.share(), b.sent(), b.received()));
    }

    public void share(String user, long amount) {
        var b = balance(user);
        people.put(user, new Balance(user, b.paid(), b.share() + amount, b.sent(), b.received()));
    }

    public void transfer(String from, String to, long amount) {
        var sender = balance(from);
        people.put(from, new Balance(from, sender.paid(), sender.share(), sender.sent() + amount, sender.received()));
        var recipient = balance(to);
        people.put(to, new Balance(to, recipient.paid(), recipient.share(), recipient.sent(), recipient.received() + amount));
    }

    public boolean canTransfer(String from, String to, long amount) {
        return amount > 0 && amount <= MAX_TRANSFER && !from.equals(to)
            && balance(from).net() <= -amount && balance(to).net() >= amount;
    }

    public List<Transfer> suggestions() {
        var senders = new LinkedHashMap<String,Long>();
        var recipients = new LinkedHashMap<String,Long>();
        people.forEach((id, balance) -> {
            if (balance.net() < 0) senders.put(id, -balance.net());
            if (balance.net() > 0) recipients.put(id, balance.net());
        });
        var suggestions = new ArrayList<Transfer>();
        while (!senders.isEmpty()) {
            var from = senders.firstEntry();
            var to = recipients.firstEntry();
            long amount = Math.min(MAX_TRANSFER, Math.min(from.getValue(), to.getValue()));
            suggestions.add(new Transfer(from.getKey(), to.getKey(), amount));
            senders.compute(from.getKey(), (k, v) -> v == amount ? null : v - amount);
            recipients.compute(to.getKey(), (k, v) -> v == amount ? null : v - amount);
        }
        return suggestions;
    }
}
