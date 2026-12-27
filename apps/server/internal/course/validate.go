// Package course validates portable v1 content independently of the desktop.
// The server never imports a student's database and never executes JavaScript.
package course

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"learning.studio/schemas"
)

const MaxSize = 16 << 20

var FileName = regexp.MustCompile("^[A-Za-z0-9_.-]+[.]js$")
var versionPattern = regexp.MustCompile("^(0|[1-9][0-9]{0,5})[.](0|[1-9][0-9]{0,5})[.](0|[1-9][0-9]{0,5})$")

func Version(s string) (int64, bool) {
	if !versionPattern.MatchString(s) {
		return 0, false
	}
	var code int64
	for _, p := range strings.Split(s, ".") {
		v, _ := strconv.Atoi(p)
		code = code*1_000_000 + int64(v)
	}
	return code, true
}

type Info struct {
	Title                     string
	Goal                      string
	LessonTitles              []string
	Minutes, Questions, Tests int
	Bytes                     []byte
}

func Schema() (*jsonschema.Schema, error) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(schemas.CourseV1))
	if err != nil {
		return nil, err
	}
	c := jsonschema.NewCompiler()
	const uri = "urn:learning-studio:course-v1"
	if err = c.AddResource(uri, doc); err != nil {
		return nil, err
	}
	return c.Compile(uri)
}

// Reject ambiguous duplicate object fields before unmarshalling. Keep numeric
// representations intact, particularly exercise data containing large IDs.
func value(d *json.Decoder, depth int) (any, error) {
	if depth > 64 {
		return nil, errors.New("JSON 嵌套超过 64 层")
	}
	tok, err := d.Token()
	if err != nil {
		return nil, err
	}
	switch t := tok.(type) {
	case json.Delim:
		if t == '{' {
			m := map[string]any{}
			for d.More() {
				k, e := d.Token()
				if e != nil {
					return nil, e
				}
				key, ok := k.(string)
				if !ok {
					return nil, errors.New("JSON 需要字段名")
				}
				if _, exists := m[key]; exists {
					return nil, errors.New("JSON 有重复字段")
				}
				v, e := value(d, depth+1)
				if e != nil {
					return nil, e
				}
				m[key] = v
			}
			_, e := d.Token()
			return m, e
		}
		if t == '[' {
			list := []any{}
			for d.More() {
				v, e := value(d, depth+1)
				if e != nil {
					return nil, e
				}
				list = append(list, v)
			}
			_, e := d.Token()
			return list, e
		}
		return nil, errors.New("JSON 分隔符无效")
	case json.Number:
		if len(t) > 128 {
			return nil, errors.New("数值过长")
		}
		if _, err := t.Float64(); err != nil {
			return nil, errors.New("数值超出范围")
		}
	}
	return tok, nil
}

func Decode(raw []byte) (any, error) {
	if !utf8.Valid(raw) {
		return nil, errors.New("文件应使用 UTF-8 编码")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	x, err := value(d, 0)
	if err != nil {
		return nil, err
	}
	if _, err = d.Token(); err != io.EOF {
		return nil, errors.New("JSON 末尾有多余内容")
	}
	return x, nil
}
func encoded(v any) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil
	}
	return bytes.TrimSuffix(b.Bytes(), []byte("\n"))
}
func ValidText(s string, limit int) bool {
	return strings.TrimSpace(s) != "" && len(s) <= limit && !strings.ContainsRune(s, 0)
}

type object = map[string]any

func text(m object, k string) string { s, _ := m[k].(string); return s }
func integer(m object, k string) (int, bool) {
	n, ok := m[k].(json.Number)
	if !ok {
		return 0, false
	}
	i, e := strconv.Atoi(n.String())
	return i, e == nil
}
func Validate(schema *jsonschema.Schema, raw json.RawMessage) (*Info, error) {
	if len(raw) == 0 || len(raw) > MaxSize {
		return nil, errors.New("课程包应为 1 字节到 16 MiB 的 JSON")
	}
	pack, e := Decode(raw)
	if e != nil {
		return nil, e
	}
	if err := schema.Validate(pack); err != nil {
		var ve *jsonschema.ValidationError
		if errors.As(err, &ve) {
			for len(ve.Causes) > 0 {
				ve = ve.Causes[0]
			}
			loc := strings.Join(ve.InstanceLocation, " / ")
			if loc != "" && len(loc) <= 150 {
				return nil, fmt.Errorf("课程格式不符合 v1，请检查 %s", loc)
			}
		}
		return nil, errors.New("课程格式不符合 v1，请检查课程元数据和未知字段")
	}
	m := pack.(object)
	if n, ok := integer(m, "schema_version"); !ok || n != 1 {
		return nil, errors.New("只支持整数格式版本 1")
	}
	info := &Info{Title: text(m, "title"), Goal: text(m, "goal")}
	if !ValidText(info.Title, 180) || !ValidText(info.Goal, 2000) {
		return nil, errors.New("课程标题或目标为空或超长")
	}
	for i, item := range m["lessons"].([]any) {
		l := item.(object)
		if !ValidText(text(l, "title"), 160) {
			return nil, fmt.Errorf("第 %d 章标题为空或超长", i+1)
		}
		info.LessonTitles = append(info.LessonTitles, text(l, "title"))
		content := l["content"].(object)
		if err := lesson(info, content); err != nil {
			return nil, fmt.Errorf("第 %d 章 · %w", i+1, err)
		}
	}
	info.Bytes = encoded(pack)
	if len(info.Bytes) == 0 || len(info.Bytes) > MaxSize {
		return nil, errors.New("课程数据超出大小限制")
	}
	return info, nil
}

// Structural types, endpoints of integer ranges and list sizes are guaranteed
// by the shared schema. The remaining checks match studio-course byte limits.
func lesson(info *Info, c object) error {
	minutes, ok := integer(c, "minutes")
	if !ok {
		return errors.New("时长需要整数")
	}
	if _, ok := integer(c, "pass_score"); !ok {
		return errors.New("及格线需要整数")
	}
	info.Minutes += minutes
	if !ValidText(text(c, "summary"), 1400) {
		return errors.New("章节导语无效")
	}
	for _, g := range c["goals"].([]any) {
		if !ValidText(g.(string), 500) {
			return errors.New("学习目标无效")
		}
	}
	for _, s := range c["sections"].([]any) {
		m := s.(object)
		if !ValidText(text(m, "title"), 160) || !ValidText(text(m, "body"), 20_000) || len(text(m, "example")) > 65536 || len(text(m, "module")) > 65536 || len(text(m, "experiment")) > 3000 {
			return errors.New("知识点正文或示例不符合要求")
		}
		for _, key := range []string{"module", "example", "experiment"} {
			if _, ok := m[key]; !ok {
				m[key] = ""
			}
		}
	}
	for i, q := range c["quiz"].([]any) {
		m := q.(object)
		options := m["choices"].([]any)
		answer, ok := integer(m, "answer")
		if !ok || answer < 0 || answer >= len(options) {
			return fmt.Errorf("第 %d 题答案编号越界", i+1)
		}
		if !ValidText(text(m, "prompt"), 3000) || !ValidText(text(m, "why"), 3000) {
			return errors.New("题干或解析无效")
		}
		for _, o := range options {
			if !ValidText(o.(string), 1200) {
				return errors.New("自测选项无效")
			}
		}
		info.Questions++
	}
	a := c["assignment"].(object)
	if _, ok := a["module"]; !ok {
		a["module"] = ""
	}
	filename := text(a, "filename")
	if len(filename) > 64 || filename == "tools.js" || !FileName.MatchString(filename) {
		return errors.New("作业文件名无效")
	}
	if !ValidText(text(a, "brief"), 20_000) || !ValidText(text(a, "starter"), 65536) || !ValidText(text(a, "explain"), 3000) || len(text(a, "module")) > 65536 {
		return errors.New("作业要求或代码不符合要求")
	}
	for _, r := range a["rubric"].([]any) {
		if !ValidText(r.(string), 1500) {
			return errors.New("评分标准无效")
		}
	}
	for _, test := range a["cases"].([]any) {
		m := test.(object)
		if !ValidText(text(m, "name"), 150) || len(text(m, "expected")) > 8192 || len(encoded(m["input"])) > 16384 {
			return errors.New("作业输入、输出或用例名无效")
		}
		info.Tests++
	}
	if len(encoded(c)) > 512<<10 {
		return errors.New("单章不能超过 512 KiB")
	}
	return nil
}
