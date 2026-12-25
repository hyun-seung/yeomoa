CREATE TABLE personal_task_templates (
    user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    id text NOT NULL,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 40),
    names text[] NOT NULL CHECK (cardinality(names) BETWEEN 1 AND 50),
    version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
    PRIMARY KEY (user_id, id),
    UNIQUE (user_id, title)
);
