package dev.yeomoa;

import dev.yeomoa.HistoryService.Event;
import dev.yeomoa.HistoryService.Field;
import dev.yeomoa.itinerary.ItineraryRepository;
import dev.yeomoa.itinerary.ItineraryRepository.Entry;
import dev.yeomoa.itinerary.Plan;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ItineraryService {
    private final ItineraryRepository entries;
    private final TripService trips;
    private final ReservationService reservations;
    private final HistoryService history;

    ItineraryService(JdbcTemplate db, TripService trips, ReservationService reservations, HistoryService history) {
        this.entries = new ItineraryRepository(db);
        this.trips = trips;
        this.reservations = reservations;
        this.history = history;
    }

    void authorize(String trip, String id, String actor, Object raw, boolean lock) {
        trips.member(trip, actor, "write", lock);
        if (id != null && !id.equals("order")) entry(trip, id);
        // Receipt replay must still check every reference against the current trip.
        if (!(raw instanceof Map<?,?> body)) return;
        Object place = body.get("placeId");
        if (place != null && !place.equals(""))
            entries.place(trip, ItineraryRequests.reference(place), lock).orElseThrow(DomainFailure::notFound);
        if (body.get("ids") instanceof List<?> ids) {
            if (ids.size() > Plan.MAX_ENTRIES) throw limit();
            for (Object value : ids) entry(trip, ItineraryRequests.reference(value));
        }
    }

    private Entry entry(String trip, String id) {
        return entries.entry(trip, id).orElseThrow(DomainFailure::notFound);
    }

    private Entry activeEntry(String trip, String id) {
        Entry entry = entry(trip, id);
        if (entry.deleted()) throw DomainFailure.notFound();
        return entry;
    }

    Map<String,Object> list(String trip, String actor) {
        trips.member(trip, actor, "read", true);
        long version = entries.lockVersion(trip, false).orElseThrow(DomainFailure::notFound);
        var rows = entries.list(trip).stream().map(Sql::publicRow).toList();
        return Input.map("version", version, "entries", rows, "reservations", reservations.list(trip, actor));
    }

    private void lockVersion(String trip, long expected) {
        long version = entries.lockVersion(trip, true).orElseThrow(DomainFailure::notFound);
        if (version != expected || expected == 9007199254740991L) Input.changed(0);
    }

    private MutationService.Reply complete(String trip, long version, int status) {
        Input.changed(entries.advance(trip, version));
        return MutationService.Reply.of(status, Map.of("version", version + 1), "itinerary", trip);
    }

    private String placeName(String trip, String placeId, Entry old) {
        if (placeId == null) return null;
        var place = entries.place(trip, placeId, true).orElseThrow(DomainFailure::notFound);
        if (old != null && placeId.equals(old.plan().placeId())) return old.placeName();
        if (place.deleted())
            throw new DomainFailure(409, "PLACE_DELETED", "삭제된 장소는 새로 배치할 수 없어요. 다른 장소나 독립 일정을 선택해 주세요.");
        return place.name();
    }

    MutationService.Reply save(String trip, String id, String actor, Object raw) {
        var edit = ItineraryRequests.edit(raw);
        lockVersion(trip, edit.version());
        Plan plan = edit.plan();
        Entry old = id == null ? null : activeEntry(trip, id);
        String name = placeName(trip, plan.placeId(), old);
        if (old == null) {
            if (entries.count(trip) >= Plan.MAX_ENTRIES) throw limit();
            id = Sql.id();
            entries.insert(trip, id, actor, plan, name, entries.ids(trip, plan.day()).size());
        } else {
            String previousDay = old.plan().day();
            boolean moved = !previousDay.equals(plan.day());
            int position = moved ? entries.ids(trip, plan.day()).size() : old.position();
            entries.update(trip, id, plan, name, position);
            if (moved) entries.order(trip, entries.ids(trip, previousDay));
        }
        var reply = complete(trip, edit.version(), old == null ? 201 : 200);
        if (old == null) {
            history.append(trip, actor, Event.ITINERARY_CREATED, null, id, null, List.of());
        } else {
            var fields = changes(old.plan(), plan);
            if (!fields.isEmpty()) {
                Event event = fields.contains(Field.DAY) ? Event.ITINERARY_MOVED : Event.ITINERARY_UPDATED;
                history.append(trip, actor, event, null, id, null, fields);
            }
        }
        return reply;
    }

    private static List<Field> changes(Plan old, Plan next) {
        var fields = new ArrayList<Field>();
        if (!Objects.equals(old.title(), next.title())) fields.add(Field.IDENTITY);
        if (!Objects.equals(old.day(), next.day())) fields.add(Field.DAY);
        if (!Objects.equals(old.placeId(), next.placeId())) fields.add(Field.PLACE);
        if (!Objects.equals(old.time(), next.time()) || !Objects.equals(old.zone(), next.zone())) fields.add(Field.TIMING);
        if (!Objects.equals(old.duration(), next.duration())) fields.add(Field.DURATION);
        return fields;
    }

    MutationService.Reply delete(String trip, String id, String actor, Object raw) {
        long version = Input.version(Input.object(raw, List.of("version")).get("version"));
        lockVersion(trip, version);
        String day = activeEntry(trip, id).plan().day();
        entries.delete(trip, id);
        entries.order(trip, entries.ids(trip, day));
        var reply = complete(trip, version, 200);
        history.append(trip, actor, Event.ITINERARY_DELETED, null, id, null, List.of());
        return reply;
    }

    MutationService.Reply reorder(String trip, String actor, Object raw) {
        var order = ItineraryRequests.order(raw);
        lockVersion(trip, order.version());
        var current = entries.ids(trip, order.day());
        if (!order.matchesEntries(current))
            throw new DomainFailure(409, "VERSION_CONFLICT", "일정 구성이 달라졌어요. 최신 순서를 확인해 주세요.");
        entries.order(trip, order.ids());
        var reply = complete(trip, order.version(), 200);
        if (!current.equals(order.ids()))
            history.append(trip, actor, Event.ITINERARY_REORDERED, null, null, order.day(), List.of(Field.ORDER));
        return reply;
    }

    private static DomainFailure limit() {
        return new DomainFailure(409, "ITINERARY_LIMIT", "여행당 일정은 최대 300개예요.");
    }
}
