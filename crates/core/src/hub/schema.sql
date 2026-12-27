-- Additive extension. No changes to v1 learner records or user_version.
CREATE TABLE IF NOT EXISTS hub_settings(
    slot INTEGER PRIMARY KEY CHECK(slot=1),
    protected BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_courses(
    server_id TEXT NOT NULL, remote_id TEXT NOT NULL,
    local_id TEXT NOT NULL REFERENCES courses(id),
    version TEXT NOT NULL, sha256 TEXT NOT NULL,
    PRIMARY KEY(server_id,remote_id), UNIQUE(server_id,local_id)
);
CREATE TABLE IF NOT EXISTS hub_lessons(
    server_id TEXT NOT NULL, remote_id TEXT NOT NULL, lesson_key TEXT NOT NULL,
    lesson_id TEXT NOT NULL, synced_revision_id TEXT NOT NULL,
    PRIMARY KEY(server_id,remote_id,lesson_key),
    UNIQUE(server_id,lesson_id),
    FOREIGN KEY(server_id,remote_id) REFERENCES hub_courses(server_id,remote_id),
    FOREIGN KEY(lesson_id,synced_revision_id) REFERENCES revisions(lesson_id,id)
);
