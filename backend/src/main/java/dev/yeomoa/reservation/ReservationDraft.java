package dev.yeomoa.reservation;

import java.math.BigDecimal;
import java.util.Objects;
import java.util.Optional;

public record ReservationDraft(String title, String type, String bookingStatus, String paymentStatus,
                               String provider, String confirmationNumber, LocalTime start, LocalTime end,
                               Price price, Optional<LocalTime> cancellation, long version) {
    // A present pair with both values null explicitly clears the deadline.
    // An absent pair means an older client did not include these fields.
    public record LocalTime(String local, String zone) {}

    public record Price(String amount, String currency) {
        public boolean sameValue(Price other) {
            if (!Objects.equals(currency, other.currency)) return false;
            if (amount == null || other.amount == null) return amount == other.amount;
            return new BigDecimal(amount).compareTo(new BigDecimal(other.amount)) == 0;
        }
    }

    public ReservationDraft withPreviousDeadline(LocalTime previous) {
        if (cancellation.isPresent()) return this;
        return new ReservationDraft(title, type, bookingStatus, paymentStatus, provider, confirmationNumber,
            start, end, price, Optional.of(previous), version);
    }
}
