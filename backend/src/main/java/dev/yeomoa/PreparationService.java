package dev.yeomoa;

import dev.yeomoa.preparation.Task;
import dev.yeomoa.preparation.TaskRepository;
import dev.yeomoa.preparation.TaskTemplates;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class PreparationService {
    private final TaskRepository tasks;
    private final TripService trips;

    PreparationService(JdbcTemplate db, TripService trips) {
        this.tasks = new TaskRepository(db);
        this.trips = trips;
    }

    private static final List<Map<String,Object>> PREVIEWS = TaskTemplates.catalog().stream().map(template ->
        Input.map("id", template.id(), "title", template.title(), "items", template.items().stream()
            .map(item -> Input.map("name", item.name(), "daysBefore", item.daysBefore())).toList())).toList();

    static Map<String,Object> response(Task task) {
        return Input.map("id", task.id(), "tripId", task.tripId(), "creatorId", task.creatorId(),
            "name", task.name(), "status", task.status(), "dueDate", task.dueDate(), "assigneeId", task.assigneeId(),
            "scope", task.scope(), "version", task.version(), "createdAt", task.createdAt());
    }

    private Task get(String trip, String id, String actor, String mode, boolean includeDeleted, boolean lock) {
        trips.member(trip, actor, mode, lock);
        return tasks.find(trip, id).filter(task -> task.visibleTo(actor, includeDeleted))
            .orElseThrow(DomainFailure::notFound);
    }

    Map<String,Object> detail(String trip, String id, String actor) {
        return Map.of("task", response(get(trip, id, actor, "read", false, true)));
    }

    Map<String,Object> list(String trip, String actor) {
        trips.member(trip, actor, "read", true);
        var visible = tasks.visible(trip, actor);
        var progress = Task.completion(visible);
        return Input.map("tasks", visible.stream().map(PreparationService::response).toList(),
            "templates", PREVIEWS, "personalTemplatesEnabled", true, "completion", Input.map("done", progress.done(), "total", progress.total(),
                "percent", progress.percent()));
    }

    MutationService.Reply applyTemplate(String trip, String actor, PreparationRequests.Selection selection) {
        // Serialize applications before taking a fresh snapshot of matching tasks.
        var current = tasks.lockDeparture(trip).orElseThrow(DomainFailure::notFound);
        String start = selection.startDate();
        if (start != null && !start.equals(current.startDate()))
            throw new DomainFailure(409, "DEPARTURE_CHANGED", "출발일이 바뀌었어요. 새 날짜를 확인한 뒤 다시 선택해 주세요.");
        var names = selection.items().stream().map(TaskTemplates.Item::name).toList();
        var existing = tasks.existing(trip, actor, selection.scope(), names);
        long createdAt = System.currentTimeMillis();
        int created = 0;
        for (var item : selection.items()) {
            if (existing.contains(item.name())) continue;
            String due = start == null ? null : Input.date(LocalDate.parse(start).minusDays(item.daysBefore()).toString());
            var draft = new Task.Draft(item.name(), "todo", due, null, selection.scope(), 0);
            tasks.insert(Sql.id(), trip, actor, draft, createdAt + created);
            created++;
        }
        return MutationService.Reply.of(200, Map.of("created", created, "skipped", names.size() - created),
            "task-template", trip);
    }

    void checkWriteAccess(String trip, String id, String actor) {
        get(trip, id, actor, "write", true, false);
    }

    void authorize(String trip, String id, String actor, Task.Draft input) {
        trips.lockMembers(trip, actor, input == null ? null : input.assigneeId(), "write");
        if (id != null) get(trip, id, actor, "write", true, true);
    }

    MutationService.Reply create(String trip, String actor, Task.Draft input) {
        String id = Sql.id();
        tasks.insert(id, trip, actor, input, System.currentTimeMillis());
        return MutationService.Reply.of(201, detail(trip, id, actor), "task", id);
    }

    MutationService.Reply update(String trip, String id, String actor, Task.Draft input) {
        Task task = get(trip, id, actor, "write", false, true);
        if (!task.canSetScope(actor, input.scope()))
            throw new DomainFailure(403, "CREATOR_ONLY", "공유 범위는 작성자만 변경할 수 있어요.");
        Input.changed(tasks.update(trip, id, input));
        return MutationService.Reply.of(200, detail(trip, id, actor), "task", id);
    }

    MutationService.Reply delete(String trip, String id, String actor, Object raw) {
        long version = Input.version(Input.object(raw, List.of("version")).get("version"));
        get(trip, id, actor, "write", false, true);
        Input.changed(tasks.delete(trip, id, version));
        return MutationService.Reply.of(200, Map.of("deleted", true), "task", id);
    }
}
