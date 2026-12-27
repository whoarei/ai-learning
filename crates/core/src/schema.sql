CREATE TABLE IF NOT EXISTS courses(
 id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL,
 can_read INTEGER NOT NULL DEFAULT 0, can_assess INTEGER NOT NULL DEFAULT 0, can_teach INTEGER NOT NULL DEFAULT 0,
 CHECK(can_read OR (NOT can_assess AND NOT can_teach))
);
CREATE TABLE IF NOT EXISTS lessons(
 id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses, position INTEGER NOT NULL,
 title TEXT NOT NULL, UNIQUE(course_id,position)
);
CREATE TABLE IF NOT EXISTS revisions(
 id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL REFERENCES lessons, version INTEGER NOT NULL,
 content TEXT NOT NULL CHECK(json_valid(content)), created INTEGER NOT NULL DEFAULT(unixepoch()),
 UNIQUE(lesson_id,version), UNIQUE(lesson_id,id)
);
CREATE TABLE IF NOT EXISTS lesson_state(
 lesson_id TEXT PRIMARY KEY REFERENCES lessons,
 active_revision_id TEXT NOT NULL, FOREIGN KEY(lesson_id,active_revision_id) REFERENCES revisions(lesson_id,id)
);
CREATE TABLE IF NOT EXISTS settings(
 id INTEGER PRIMARY KEY CHECK(id=1), can_create INTEGER NOT NULL DEFAULT 0, last_lesson TEXT REFERENCES lessons
);
INSERT OR IGNORE INTO settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS drafts(
 revision_id TEXT PRIMARY KEY REFERENCES revisions, serial INTEGER NOT NULL,
 data TEXT NOT NULL CHECK(json_valid(data)), updated INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS submissions(
 submission_id TEXT PRIMARY KEY, revision_id TEXT NOT NULL REFERENCES revisions, attempt_no INTEGER NOT NULL,
 solution TEXT NOT NULL CHECK(json_valid(solution)), score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100),
 tests TEXT NOT NULL CHECK(json_valid(tests)), eligible INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(revision_id,attempt_no)
);
CREATE TABLE IF NOT EXISTS assessments(
 assessment_id TEXT PRIMARY KEY, submission_id TEXT NOT NULL UNIQUE REFERENCES submissions,
 verdict TEXT NOT NULL CHECK(verdict IN ('pass','revise')), data TEXT NOT NULL CHECK(json_valid(data)),
 created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE TABLE IF NOT EXISTS practice(
 id TEXT PRIMARY KEY,revision_id TEXT NOT NULL REFERENCES revisions, data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE INDEX IF NOT EXISTS extra_work ON practice(revision_id);
CREATE TABLE IF NOT EXISTS receipts(
 tool TEXT NOT NULL, request_id TEXT NOT NULL, course_id TEXT NOT NULL REFERENCES courses,
 fingerprint BLOB NOT NULL, response TEXT NOT NULL CHECK(json_valid(response)), PRIMARY KEY(tool,request_id)
);
CREATE TABLE IF NOT EXISTS bundled(
 id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses
);
CREATE VIEW IF NOT EXISTS current_lessons AS
 SELECT l.id,l.title,l.course_id,l.position,
        rv.id AS latest_id, rv.version AS latest_version,
        COALESCE(st.active_revision_id,rv.id) AS revision_id, coalesce(ar.version,rv.version) AS version,
        s.submission_id, s.attempt_no, s.score, s.created, a.verdict, a.data AS feedback,
        CASE WHEN rv.id IS NULL THEN 'unpublished'
             WHEN st.lesson_id IS NULL THEN 'new'
             WHEN s.submission_id IS NULL THEN 'learning'
             WHEN a.verdict IS NULL THEN 'pending'
             WHEN a.verdict='pass' AND s.eligible THEN 'passed'
             ELSE 'revise' END AS status
 FROM lessons l
 LEFT JOIN revisions rv ON rv.id=(SELECT id FROM revisions WHERE lesson_id=l.id ORDER BY version DESC LIMIT 1)
 LEFT JOIN lesson_state st ON st.lesson_id=l.id
 LEFT JOIN revisions ar ON ar.id=st.active_revision_id
 LEFT JOIN submissions s ON s.submission_id=(SELECT submission_id FROM submissions WHERE revision_id=st.active_revision_id ORDER BY attempt_no DESC LIMIT 1)
 LEFT JOIN assessments a ON a.submission_id=s.submission_id;
PRAGMA user_version=1;
