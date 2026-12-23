package dev.yeomoa;

import dev.yeomoa.preparation.Task;
import dev.yeomoa.preparation.TaskTemplates;
import java.util.List;

final class PreparationRequests {
    private PreparationRequests() {}

    private static final List<String> SCOPES = List.of("shared", "private");
    private static final List<String> STATUSES = List.of("todo", "progress", "done", "na");

    static Task.Draft task(Object raw, boolean editing) {
        var body = Input.object(raw, editing
            ? List.of("name", "status", "dueDate", "assigneeId", "scope", "version")
            : List.of("name", "status", "dueDate", "assigneeId", "scope"));
        String status = Input.choice(Input.defaultValue(body, "status", "todo"), STATUSES,
            "INVALID_STATUS", "준비 상태를 확인해 주세요.");
        String scope = Input.choice(Input.defaultValue(body, "scope", "shared"), SCOPES,
            "INVALID_SCOPE", "공유 범위를 확인해 주세요.");
        Object assignee = body.get("assigneeId");
        if ("".equals(assignee)) assignee = null;
        if (assignee != null && (!(assignee instanceof String id) || id.length() > 64))
            throw new DomainFailure(400, "INVALID_ASSIGNEE", "여행 참여자를 선택해 주세요.");
        return new Task.Draft(Input.text(body.get("name"), "준비할 일", 100), status,
            Input.date(body.get("dueDate")), MutationService.utf8((String) assignee), scope,
            editing ? Input.version(body.get("version")) : 0);
    }

    record Selection(List<TaskTemplates.Item> items, String scope, String startDate) {}

    static Selection template(Object raw) {
        var body = Input.object(raw, List.of("template", "names", "scope", "startDate"));
        var items = TaskTemplates.select(body.get("template"), body.get("names")).orElseThrow(() ->
            new DomainFailure(400, "INVALID_TEMPLATE", "템플릿에서 추가할 항목을 다시 선택해 주세요."));
        String scope = Input.choice(body.get("scope"), SCOPES, "INVALID_SCOPE", "공유 범위를 선택해 주세요.");
        return new Selection(items, scope, Input.date(body.get("startDate")));
    }
}
