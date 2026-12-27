package hub

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"learning.studio/hub/internal/course"
)

type fakeClient struct {
	h      http.Handler
	cookie *http.Cookie
	key    string
}
type fields = map[string]any

func (a fakeClient) call(method, path string, payload any) *httptest.ResponseRecorder {
	var data []byte
	if payload != nil {
		data, _ = json.Marshal(payload)
	}
	r := httptest.NewRequest(method, "/api/v1"+path, bytes.NewReader(data))
	r.Header.Set("Content-Type", "application/json")
	if a.cookie != nil {
		r.AddCookie(a.cookie)
		r.Header.Set("X-Learning-Hub", "1")
	}
	if a.key != "" {
		r.Header.Set("Authorization", "Bearer "+a.key)
	}
	if path == "/session" {
		r.Header.Set("X-Learning-Hub", "1")
	}
	w := httptest.NewRecorder()
	a.h.ServeHTTP(w, r)
	return w
}
func check(t *testing.T, r *httptest.ResponseRecorder, status int) fields {
	t.Helper()
	if r.Code != status {
		t.Fatalf("wanted %d, got %d: %.350s", status, r.Code, r.Body.String())
	}
	if status == 204 {
		return nil
	}
	var body fields
	if err := json.Unmarshal(r.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body
}
func login(t *testing.T, h *Hub, secret string) fakeClient {
	t.Helper()
	a := fakeClient{h: h.Router()}
	res := a.call("POST", "/session", fields{"secret": secret})
	check(t, res, 200)
	a.cookie = res.Result().Cookies()[0]
	if a.cookie.SameSite != http.SameSiteStrictMode || !a.cookie.HttpOnly {
		t.Fatal("insecure cookie")
	}
	return a
}
func start(t *testing.T) (*Hub, fakeClient) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	h, e := Open(dir, "")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { h.Close() })
	adminKey, e := os.ReadFile(filepath.Join(dir, "admin-key.txt"))
	if e != nil {
		t.Fatal(e)
	}
	return h, login(t, h, strings.TrimSpace(string(adminKey)))
}
func issue(t *testing.T, admin fakeClient, role string) (fakeClient, string) {
	t.Helper()
	key := check(t, admin.call("POST", "/keys", fields{"name": "client", "role": role}), 201)
	return fakeClient{h: admin.h, key: key["token"].(string)}, key["key"].(fields)["id"].(string)
}
func sample(t *testing.T) fields {
	t.Helper()
	data, e := os.ReadFile("../../../../courses/javascript-seven.json")
	if e != nil {
		t.Fatal(e)
	}
	var obj fields
	if err := json.Unmarshal(data, &obj); err != nil {
		t.Fatal(err)
	}
	return fields{"pack": obj, "lesson_keys": []string{"a", "b", "c", "d", "e", "f", "g"}, "note": "第一版", "category": "软件", "tags": []string{"JS", "JS"}}
}

const base = "/courses/js"
const v1 = base + "/versions/1.0.0"

func TestAuthorization(t *testing.T) {
	_, admin := start(t)
	guest := fakeClient{h: admin.h}
	check(t, guest.call("GET", "/courses", nil), 401)
	check(t, guest.call("POST", "/session", fields{"secret": "wrong"}), 401)
	reader, id := issue(t, admin, "reader")
	check(t, reader.call("PUT", v1, sample(t)), 403)
	check(t, reader.call("GET", "/keys", nil), 403)
	writer, _ := issue(t, admin, "publisher")
	another, _ := issue(t, admin, "publisher")
	check(t, writer.call("PUT", v1, sample(t)), 201)
	check(t, another.call("PUT", v1, sample(t)), 403)
	check(t, writer.call("PATCH", base, fields{"base_version": "1.0.0", "published": false}), 403)
	res := admin.call("GET", "/keys", nil)
	if strings.Contains(res.Body.String(), reader.key) || strings.Contains(res.Body.String(), "digest") {
		t.Fatal("credential leaked")
	}
	check(t, admin.call("DELETE", "/keys/"+id, nil), 204)
	check(t, reader.call("GET", "/courses", nil), 401)
	req := httptest.NewRequest("POST", "/api/v1/keys", nil)
	req.AddCookie(admin.cookie)
	req.Header.Set("Origin", "https://wrong.invalid")
	w := httptest.NewRecorder()
	admin.h.ServeHTTP(w, req)
	check(t, w, 403)
	check(t, admin.call("DELETE", "/session", nil), 204)
	check(t, admin.call("GET", "/me", nil), 401)
}
func TestCourseLifecycle(t *testing.T) {
	h, a := start(t)
	reader, _ := issue(t, a, "reader")
	pack := sample(t)
	r := check(t, a.call("PUT", v1, pack), 201)
	sum := r["release"].(fields)["sha256"].(string)
	old := reader.call("GET", v1+"/download", nil)
	if old.Code != 200 || digest(old.Body.Bytes()) != sum {
		t.Fatal("incorrect download")
	}
	check(t, a.call("PUT", v1, pack), 200)
	pack["note"] = "改动"
	check(t, a.call("PUT", v1, pack), 409)
	check(t, a.call("PUT", base+"/versions/1.2.0", pack), 409)
	pack["base_version"] = "1.0.0"
	pack["lesson_keys"] = []string{"a", "b", "c", "d", "e", "f", "new"}
	check(t, a.call("PUT", base+"/versions/1.2.0", pack), 409)
	pack["lesson_keys"] = []string{"a", "b", "c", "d", "e", "f", "g"}
	check(t, a.call("PUT", base+"/versions/1.2.0", pack), 201)
	pack["base_version"] = "1.2.0"
	check(t, a.call("PUT", base+"/versions/1.10.0", pack), 201)
	check(t, a.call("PUT", base+"/versions/1.8.0", pack), 409)
	meta := check(t, reader.call("GET", base, nil), 200)
	releases := meta["versions"].([]any)
	if len(releases) != 3 || releases[0].(fields)["version"] != "1.10.0" || meta["course"].(fields)["downloads"] != float64(1) {
		t.Fatal("incorrect manifest")
	}
	check(t, a.call("PATCH", base, fields{"base_version": "1.10.0", "category": "Web", "tags": []string{"Lab", "JS"}, "published": false}), 200)
	if check(t, reader.call("GET", "/courses", nil), 200)["total"] != float64(0) {
		t.Fatal("hidden course visible")
	}
	check(t, reader.call("GET", v1+"/download", nil), 404)
	check(t, reader.call("GET", base, nil), 404)
	check(t, a.call("GET", v1+"/download?preview=1", nil), 200)
	check(t, a.call("PATCH", base, fields{"base_version": "1.10.0", "published": true}), 200)
	if check(t, reader.call("GET", "/courses?q=javascript&category=Web&tag=Lab", nil), 200)["total"] != float64(1) {
		t.Fatal("metadata not persisted")
	}
	if err := os.WriteFile(h.path(sum), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	check(t, reader.call("GET", v1+"/download", nil), 503)
}
func TestRacingVersions(t *testing.T) {
	_, a := start(t)
	check(t, a.call("PUT", v1, sample(t)), 201)
	var wg sync.WaitGroup
	codes := make(chan int, 6)
	for i := 1; i <= 6; i++ {
		payload := sample(t)
		payload["base_version"] = "1.0.0"
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes <- a.call("PUT", fmt.Sprintf("%s/versions/1.1.%d", base, i), payload).Code
		}()
	}
	wg.Wait()
	close(codes)
	n := 0
	for code := range codes {
		if code == 201 {
			n++
		} else if code != 409 {
			t.Fatalf("unexpected status %d", code)
		}
	}
	if n != 1 {
		t.Fatalf("expected 1 winner got %d", n)
	}
}
func TestDurableLibrary(t *testing.T) {
	h, a := start(t)
	b, _ := issue(t, a, "reader")
	check(t, a.call("PUT", v1, sample(t)), 201)
	if err := h.Close(); err != nil {
		t.Fatal(err)
	}
	h2, err := Open(h.dir, "")
	if err != nil {
		t.Fatal(err)
	}
	defer h2.Close()
	if h2.ID != h.ID {
		t.Fatal("identity changed")
	}
	b.h = h2.Router()
	check(t, b.call("GET", v1+"/download", nil), 200)
	a.h = b.h
	check(t, a.call("GET", "/keys", nil), 401)
}
func TestRejectInvalidPackage(t *testing.T) {
	_, a := start(t)
	for _, name := range []string{"note", "answers", "marks", "access_token"} {
		s := sample(t)
		s["pack"].(fields)[name] = "private"
		check(t, a.call("PUT", v1, s), 422)
	}
	bad := sample(t)
	lesson := bad["pack"].(fields)["lessons"].([]any)[0].(fields)["content"].(fields)
	lesson["quiz"].([]any)[0].(fields)["answer"] = 9
	check(t, a.call("PUT", v1, bad), 422)
	s := sample(t)
	s["lesson_keys"] = []string{"a", "b", "c", "d", "e", "f", "a"}
	check(t, a.call("PUT", v1, s), 400)
	if _, e := course.Decode([]byte("{\"a\":0,\"a\":1}")); e == nil {
		t.Fatal("duplicate JSON field accepted")
	}
	for _, badVersion := range []string{"1", "v0.1.0", "01.2.3", "1.0.-1", "1.1.1000000"} {
		if _, ok := course.Version(badVersion); ok {
			t.Fatal("invalid version accepted")
		}
	}
	if check(t, a.call("GET", "/courses", nil), 200)["total"] != float64(0) {
		t.Fatal("validation left state")
	}
}
