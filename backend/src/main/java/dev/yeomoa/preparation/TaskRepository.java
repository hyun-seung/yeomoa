package dev.yeomoa.preparation;

import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

public final class TaskRepository {
    private final JdbcTemplate db;

    public TaskRepository(JdbcTemplate db) {
        this.db = db;
    }

    private static final String SELECT = """
        SELECT id, trip_id, creator_id, name, status, due_date, assignee_id, scope, version, deleted, created_at
        FROM tasks
        """;
    private static final RowMapper<Task> ROW = (rs, index) -> new Task(
        rs.getString("id"), rs.getString("trip_id"), rs.getString("creator_id"), rs.getString("name"),
        rs.getString("status"), rs.getString("due_date"), rs.getString("assignee_id"), rs.getString("scope"),
        rs.getLong("version"), rs.getBoolean("deleted"), rs.getLong("created_at"));

    public Optional<Task> find(String trip, String id) {
        return db.query(SELECT + "WHERE id=? AND trip_id=?", ROW, id, trip).stream().findFirst();
    }

    public List<Task> visible(String trip, String actor) {
        return db.query(SELECT + """
            WHERE trip_id=? AND NOT deleted AND (scope='shared' OR creator_id=?)
            ORDER BY created_at, id COLLATE "C"
            """, ROW, trip, actor);
    }

    public void insert(String id, String trip, String actor, Task.Draft task, long createdAt) {
        db.update("""
            INSERT INTO tasks(id,trip_id,creator_id,name,status,due_date,assignee_id,scope,created_at)
            VALUES(?,?,?,?,?,?,?,?,?)
            """, id, trip, actor, task.name(), task.status(), task.dueDate(), task.assigneeId(), task.scope(), createdAt);
    }

    public int update(String trip, String id, Task.Draft task) {
        return db.update("""
            UPDATE tasks SET name=?,status=?,due_date=?,assignee_id=?,scope=?,version=version+1
            WHERE trip_id=? AND id=? AND version=? AND NOT deleted AND version<9007199254740991
            """, task.name(), task.status(), task.dueDate(), task.assigneeId(), task.scope(), trip, id, task.version());
    }

    public int delete(String trip, String id, long version) {
        return db.update("""
            UPDATE tasks SET deleted=true,version=version+1
            WHERE trip_id=? AND id=? AND version=? AND NOT deleted AND version<9007199254740991
            """, trip, id, version);
    }

    // A trip with undecided dates has a row but a null start date.
    public record Departure(String startDate) {}

    public Optional<Departure> lockDeparture(String trip) {
        return db.query("SELECT start_date FROM trips WHERE id=? FOR NO KEY UPDATE",
            (rs, index) -> new Departure(rs.getString("start_date")), trip).stream().findFirst();
    }

    public List<String> existing(String trip, String actor, String scope, List<String> names) {
        return db.queryForList("""
            SELECT name FROM tasks WHERE trip_id=? AND NOT deleted AND scope=?
            AND (scope='shared' OR creator_id=?) AND name=ANY(?)
            """, String.class, trip, scope, actor, names.toArray(String[]::new));
    }
}
