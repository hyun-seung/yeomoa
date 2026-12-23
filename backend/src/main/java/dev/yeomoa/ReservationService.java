package dev.yeomoa;

import dev.yeomoa.HistoryService.Event;
import dev.yeomoa.HistoryService.Field;
import dev.yeomoa.reservation.ReservationDraft;
import dev.yeomoa.reservation.ReservationDraft.LocalTime;
import dev.yeomoa.reservation.ReservationDraft.Price;
import dev.yeomoa.reservation.ReservationRepository;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ReservationService {
    private final ReservationRepository reservations;
    private final TripService trips;
    private final HistoryService history;

    ReservationService(JdbcTemplate db, TripService trips, HistoryService history) {
        this.reservations = new ReservationRepository(db);
        this.trips = trips;
        this.history = history;
    }

    Map<String,Object> get(String trip, String id, String actor, String mode, boolean lock) {
        trips.member(trip, actor, mode, lock);
        return reservations.find(trip, id).map(Sql::publicRow).orElseThrow(DomainFailure::notFound);
    }

    List<Map<String,Object>> list(String trip, String actor) {
        trips.member(trip, actor, "read", true);
        return reservations.list(trip).stream().map(Sql::publicRow).toList();
    }

    MutationService.Reply save(String trip, String id, String actor, ReservationDraft draft) {
        boolean editing = id != null;
        if (editing) {
            var old = reservations.lock(trip, id).orElseThrow(DomainFailure::notFound);
            var next = draft.withPreviousDeadline(time(old, "cancel_by"));
            var changed = changes(old, next);
            Input.changed(reservations.update(trip, id, next));
            if (!changed.isEmpty()) {
                boolean cancelled = changed.contains(Field.BOOKING_STATUS) && "cancelled".equals(next.bookingStatus());
                history.append(trip, actor, cancelled ? Event.RESERVATION_CANCELLED : Event.RESERVATION_UPDATED,
                    id, null, null, changed);
            }
        } else {
            id = Sql.id();
            reservations.insert(trip, id, draft);
            history.append(trip, actor, Event.RESERVATION_CREATED, id, null, null, List.of());
        }
        return MutationService.Reply.of(editing ? 200 : 201,
            Map.of("reservation", get(trip, id, actor, "read", true)), "reservation", id);
    }

    private static LocalTime time(Map<String,Object> row, String key) {
        return new LocalTime((String) row.get(key + "_local"), (String) row.get(key + "_zone"));
    }

    private static List<Field> changes(Map<String,Object> old, ReservationDraft next) {
        var changed = EnumSet.noneOf(Field.class);
        if (!next.title().equals(old.get("title")) || !next.type().equals(old.get("type"))) changed.add(Field.IDENTITY);
        if (!next.bookingStatus().equals(old.get("booking_status"))) changed.add(Field.BOOKING_STATUS);
        if (!next.paymentStatus().equals(old.get("payment_status"))) changed.add(Field.PAYMENT_STATUS);
        if (!Objects.equals(next.provider(), old.get("provider"))
            || !Objects.equals(next.confirmationNumber(), old.get("confirmation_number"))) changed.add(Field.BOOKING_DETAILS);
        if (!next.start().equals(time(old, "start")) || !next.end().equals(time(old, "end"))
            || !next.cancellation().orElseThrow().equals(time(old, "cancel_by"))) changed.add(Field.TIMING);
        var price = new Price((String) old.get("amount"), (String) old.get("currency"));
        if (!price.sameValue(next.price())) changed.add(Field.COST);
        return List.copyOf(changed);
    }
}
