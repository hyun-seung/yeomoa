package dev.yeomoa;

import static org.junit.jupiter.api.Assertions.*;

import dev.yeomoa.preparation.Task;
import dev.yeomoa.preparation.TaskTemplates;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

class PreparationDomainTest {
    @Test void editingTrimsClientWhitespaceButStillRejectsControlsAndUnsafeVersions() {
        var task = PreparationRequests.task(Map.of("name", "\uFEFF  여권\u00A0", "version", 1), true);
        assertEquals("여권", task.name());
        assertEquals("shared", task.scope());
        assertEquals("todo", task.status());
        assertEquals("INVALID_INPUT", assertThrows(DomainFailure.class, () ->
            PreparationRequests.task(Map.of("name", "여권\n"), false)).code);
        assertEquals("INVALID_VERSION", assertThrows(DomainFailure.class, () ->
            PreparationRequests.task(Map.of("name", "여권", "version", 9007199254740992L), true)).code);
    }

    private Task task(String status, String scope, boolean deleted) {
        return new Task("item", "trip", "author", "준비", status, null, null, scope, 2, deleted, 12);
    }

    @Test void deletedReplayStillRespectsPrivacyAndOnlyCreatorChangesScope() {
        var privateTask = task("todo", "private", true);
        assertFalse(privateTask.visibleTo("other", true));
        assertFalse(privateTask.visibleTo("author", false));
        assertTrue(privateTask.visibleTo("author", true));
        var shared = task("todo", "shared", false);
        assertTrue(shared.visibleTo("other", false));
        assertTrue(shared.canSetScope("other", "shared"));
        assertFalse(shared.canSetScope("other", "private"));
        assertTrue(shared.canSetScope("author", "private"));
    }

    @Test void completionExcludesNotApplicableAndRoundsToNearestPercent() {
        var na = task("na", "shared", false);
        assertEquals(0, Task.completion(List.of(na)).percent());
        var done = task("done", "shared", false);
        var progress = Task.completion(List.of(done, done, na, task("progress", "private", false)));
        assertEquals(new Task.Completion(2, 3), progress);
        assertEquals(67, progress.percent());
    }

    @Test void taskResponsePreservesNullableFieldsAndOmitsInternalFlags() {
        var body = PreparationService.response(task("done", "shared", false));
        assertEquals(Set.of("id", "tripId", "creatorId", "name", "status", "dueDate", "assigneeId",
            "scope", "version", "createdAt"), body.keySet());
        assertNull(body.get("dueDate"));
        assertNull(body.get("assigneeId"));
    }

    @Test void templateSelectionPreservesCatalogOrderAndRejectsPartialOrDuplicateInput() {
        var selected = TaskTemplates.select("domestic", List.of("충전기 챙기기", "숙소 예약하기")).orElseThrow();
        assertEquals(List.of("숙소 예약하기", "충전기 챙기기"), selected.stream().map(TaskTemplates.Item::name).toList());
        for (var names : List.of(List.of("숙소 예약하기", "숙소 예약하기"), List.of("숙소 예약하기", "기타"))) {
            var error = assertThrows(DomainFailure.class, () -> PreparationRequests.template(
                Map.of("template", "domestic", "scope", "shared", "names", names)));
            assertEquals("INVALID_TEMPLATE", error.code);
            assertEquals(400, error.status);
        }
    }
}
