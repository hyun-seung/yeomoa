package dev.yeomoa.preparation;

import java.util.List;

public record Task(String id, String tripId, String creatorId, String name, String status, String dueDate,
                   String assigneeId, String scope, long version, boolean deleted, long createdAt) {
    public record Draft(String name, String status, String dueDate, String assigneeId, String scope, long version) {}

    public boolean visibleTo(String actor, boolean includeDeleted) {
        return (includeDeleted || !deleted) && ("shared".equals(scope) || creatorId.equals(actor));
    }

    public boolean canSetScope(String actor, String next) {
        return scope.equals(next) || creatorId.equals(actor);
    }

    public record Completion(long done, long total) {
        public long percent() {
            return total == 0 ? 0 : Math.round(done * 100.0 / total);
        }
    }

    public static Completion completion(List<Task> visible) {
        long done = visible.stream().filter(task -> "done".equals(task.status)).count();
        long total = visible.stream().filter(task -> !"na".equals(task.status)).count();
        return new Completion(done, total);
    }
}
