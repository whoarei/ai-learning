// Package schemas embeds the same checked-in JSON contract used by the desktop tools.
package schemas

import _ "embed"

//go:embed course-v1.schema.json
var CourseV1 []byte
