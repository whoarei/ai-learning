package hub

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"learning.studio/hub/internal/course"
)

var validID = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$")

func conflict(msg string) error { return &problem{409, "VERSION_CONFLICT", msg} }
func get(db *gorm.DB, id string) (Course, bool, error) {
	if !validID.MatchString(id) {
		return Course{}, false, missing()
	}
	var row Course
	err := db.Where("id = ?", id).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return row, false, nil
	}
	return row, err == nil, err
}

func visible(db *gorm.DB, id string, a actor) (Course, error) {
	row, exists, e := get(db, id)
	if e != nil {
		return row, e
	}
	if !exists || (!row.Published && !a.admin()) {
		return row, missing()
	}
	row.CanPublish = a.canPublish(row)
	return row, nil
}
func (h *Hub) list(c *gin.Context) {
	a := actorOf(c)
	q := h.db.Order("updated_at DESC, id ASC")
	if !a.admin() {
		q = q.Where("published = ?", true)
	}
	if v := c.Query("category"); v != "" {
		q = q.Where("category = ?", v)
	}
	var rows []Course
	if err := q.Find(&rows).Error; err != nil {
		failure(c, err)
		return
	}
	search := strings.ToLower(strings.TrimSpace(c.Query("q")))
	items := make([]Course, 0, len(rows))
	for _, row := range rows {
		if search != "" && !strings.Contains(strings.ToLower(strings.Join([]string{row.Title, row.Goal, row.Category, strings.Join(row.Tags, " ")}, " ")), search) {
			continue
		}
		if tag := c.Query("tag"); tag != "" && !slices.Contains(row.Tags, tag) {
			continue
		}
		row.CanPublish = a.canPublish(row)
		items = append(items, row)
	}
	c.JSON(200, gin.H{"hub_id": h.ID, "courses": items, "total": len(items)})
}
func (h *Hub) detail(c *gin.Context) {
	var row Course
	var versions []Release
	err := h.db.Transaction(func(tx *gorm.DB) error {
		var e error
		row, e = visible(tx, c.Param("id"), actorOf(c))
		if e != nil {
			return e
		}
		return tx.Where("course_id = ?", row.ID).Order("number DESC").Find(&versions).Error
	})
	if err != nil {
		failure(c, err)
		return
	}
	c.JSON(200, gin.H{"hub_id": h.ID, "course": row, "versions": versions})
}

type publication struct {
	Base      string          `json:"base_version"`
	Keys      []string        `json:"lesson_keys"`
	Category  string          `json:"category"`
	Tags      []string        `json:"tags"`
	Note      string          `json:"note"`
	Pack      json.RawMessage `json:"pack"`
	Published *bool           `json:"published,omitempty"`
}

func labels(category string, tags []string) (string, []string, error) {
	category = strings.TrimSpace(category)
	if category == "" {
		category = "未分类"
	}
	if !course.ValidText(category, 90) || len(tags) > 12 {
		return "", nil, invalid("分类最长 90 字节，最多添加 12 个标签。")
	}
	result := []string{}
	for _, t := range tags {
		t = strings.TrimSpace(t)
		if !course.ValidText(t, 60) {
			return "", nil, invalid("标签不能为空，且不得超过 60 字节。")
		}
		if !slices.Contains(result, t) {
			result = append(result, t)
		}
	}
	return category, result, nil
}
func keysValid(keys []string, n int) bool {
	if len(keys) != n {
		return false
	}
	seen := map[string]bool{}
	for _, key := range keys {
		if !validID.MatchString(key) || seen[key] {
			return false
		}
		seen[key] = true
	}
	return true
}
func (h *Hub) publish(c *gin.Context) {
	a := actorOf(c)
	if !a.admin() && a.Role != "publisher" {
		failure(c, denied())
		return
	}
	cid, version := c.Param("id"), c.Param("version")
	number, ok := course.Version(version)
	if !validID.MatchString(cid) || !ok {
		failure(c, invalid("课程编号或版本号无效，请使用 1.0.0 形式。"))
		return
	}
	var input publication
	if err := body(c, &input, MaxRequest); err != nil {
		failure(c, err)
		return
	}
	if !a.admin() && input.Published != nil {
		failure(c, denied())
		return
	}
	category, tags, e := labels(input.Category, input.Tags)
	if e != nil {
		failure(c, e)
		return
	}
	input.Note = strings.TrimSpace(input.Note)
	if !course.ValidText(input.Note, 2400) {
		failure(c, invalid("请填写不超过 2400 字节的更新说明。"))
		return
	}
	info, e := course.Validate(h.schema, input.Pack)
	if e != nil {
		failure(c, &problem{422, "INVALID_COURSE", e.Error()})
		return
	}
	if !keysValid(input.Keys, len(info.LessonTitles)) {
		failure(c, invalid("章节编号须与章节一一对应，且不能重复。"))
		return
	}
	sum := digest(info.Bytes)
	var row Course
	var rel Release
	created := false
	// Serialize publication and revocation, with no lock held while receiving
	// the potentially slow upload. Re-check the grant before committing.
	h.writes.Lock()
	defer h.writes.Unlock()
	err := h.db.Transaction(func(tx *gorm.DB) error {
		if !a.admin() {
			var count int64
			if e := tx.Model(&AccessKey{}).Where("id = ? AND role = ? AND revoked_at = 0", a.ID, "publisher").Count(&count).Error; e != nil {
				return e
			}
			if count != 1 {
				return denied()
			}
		}
		current, exists, e := get(tx, cid)
		if e != nil {
			return e
		}
		if exists {
			if !a.canPublish(current) {
				return denied()
			}
			var last Release
			if err := tx.Where("course_id = ? AND version = ?", cid, current.Version).First(&last).Error; err != nil {
				return err
			}
			if version == last.Version && sum == last.SHA256 && slices.Equal(input.Keys, last.LessonKeys) && input.Note == last.Note {
				if e := h.persist(sum, info.Bytes); e != nil {
					return e
				}
				row = current
				rel = last
				return nil
			}
			if current.Version != input.Base || number <= last.Number {
				return conflict("当前版本为 " + current.Version + "，请刷新后提交更高版本。")
			}
			for _, oldKey := range last.LessonKeys {
				if !slices.Contains(input.Keys, oldKey) {
					return &problem{409, "CHAPTER_CONFLICT", "存在未映射的历史章节，请为重命名的章节选择原编号。"}
				}
			}
			row = current
			// Labels are administrator-managed after the first publication.
			if !a.admin() {
				category, tags = row.Category, row.Tags
			}
		} else {
			if input.Base != "" {
				return conflict("没有找到所选基础版本。")
			}
			row = Course{ID: cid, Owner: a.ID, Published: true}
		}
		if input.Published != nil {
			row.Published = *input.Published
		}
		row.Title = info.Title
		row.Goal = info.Goal
		row.Category = category
		row.Tags = tags
		row.Version = version
		row.Note = input.Note
		row.SHA256 = sum
		row.Bytes = len(info.Bytes)
		row.VersionCount++
		row.LessonCount = len(info.LessonTitles)
		row.QuestionCount = info.Questions
		row.TestCount = info.Tests
		row.Minutes = info.Minutes
		row.UpdatedAt = time.Now().Unix()
		rel = Release{CourseID: cid, Version: version, Number: number, Title: info.Title, Note: input.Note, SHA256: sum, Bytes: len(info.Bytes), LessonKeys: input.Keys, LessonTitles: info.LessonTitles, CreatedAt: row.UpdatedAt}
		if err := h.persist(sum, info.Bytes); err != nil {
			return err
		}
		if err := tx.Save(&row).Error; err != nil {
			return err
		}
		if err := tx.Create(&rel).Error; err != nil {
			return err
		}
		created = true
		return nil
	})
	if err != nil {
		failure(c, err)
		return
	}
	row.CanPublish = a.canPublish(row)
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	c.JSON(status, gin.H{"hub_id": h.ID, "course": row, "release": rel, "created": created})
}

func (h *Hub) patch(c *gin.Context) {
	var in struct {
		Category  *string   `json:"category"`
		Tags      *[]string `json:"tags"`
		Published *bool     `json:"published"`
		Base      string    `json:"base_version"`
	}
	if err := body(c, &in, 8192); err != nil {
		failure(c, err)
		return
	}
	h.writes.Lock()
	defer h.writes.Unlock()
	row, err := visible(h.db, c.Param("id"), actorOf(c))
	if err != nil {
		failure(c, err)
		return
	}
	if in.Base != row.Version {
		failure(c, conflict("课程已更新，请刷新后重试。"))
		return
	}
	if in.Category != nil {
		row.Category = *in.Category
	}
	if in.Tags != nil {
		row.Tags = *in.Tags
	}
	if in.Published != nil {
		row.Published = *in.Published
	}
	row.Category, row.Tags, err = labels(row.Category, row.Tags)
	if err != nil {
		failure(c, err)
		return
	}
	row.UpdatedAt = time.Now().Unix()
	if err = h.db.Model(&row).Select("Category", "Tags", "Published", "UpdatedAt").Updates(&row).Error; err != nil {
		failure(c, err)
		return
	}
	c.JSON(200, row)
}

func (h *Hub) download(c *gin.Context) {
	version := c.Param("version")
	if _, ok := course.Version(version); !ok {
		failure(c, missing())
		return
	}
	actor := actorOf(c)
	row, e := visible(h.db, c.Param("id"), actor)
	if e != nil {
		failure(c, e)
		return
	}
	var release Release
	if e = h.db.Where("course_id=? AND version=?", row.ID, version).First(&release).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			e = missing()
		}
		failure(c, e)
		return
	}
	file, err := os.Open(h.path(release.SHA256))
	if err != nil {
		failure(c, &problem{503, "PACK_DAMAGED", "课程文件缺失，请联系管理员。"})
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, course.MaxSize+1))
	if err != nil || len(data) != release.Bytes || digest(data) != release.SHA256 {
		failure(c, &problem{503, "PACK_DAMAGED", "课程文件校验失败，请联系管理员。"})
		return
	}
	if !actor.admin() || c.Query("preview") != "1" {
		if err := h.db.Model(&Course{}).Where("id=?", row.ID).UpdateColumn("downloads", gorm.Expr("downloads + 1")).Error; err != nil {
			failure(c, err)
			return
		}
	}
	c.Header("ETag", "\""+release.SHA256+"\"")
	c.Header("Content-Disposition", "attachment; filename=\""+row.ID+"-"+version+".course.json\"")
	c.Data(200, "application/json; charset=utf-8", data)
}
