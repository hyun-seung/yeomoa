package dev.yeomoa.itinerary;

import java.util.HashSet;
import java.util.List;

public record Plan(String title, String day, String placeId, String time, String zone, Integer duration) {
    // A whole day of UUIDs must fit inside the existing 16KiB JSON budget.
    public static final int MAX_ENTRIES = 300;

    public record DayOrder(String day, List<String> ids, long version) {
        public DayOrder {
            ids = List.copyOf(ids);
        }

        public boolean matchesEntries(List<String> current) {
            if (ids.size() != current.size()) return false;
            var unique = new HashSet<>(ids);
            return unique.size() == ids.size() && unique.equals(new HashSet<>(current));
        }
    }
}
