package hub

import (
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"learning.studio/hub/internal/course"
)

const cookieName = "learning_session"
const sessionLife = 8 * time.Hour

type actor struct{ ID, Role, Name string }

func (a actor) admin() bool { return a.Role == "admin" }
func (a actor) canPublish(c Course) bool {
	return a.admin() || (a.Role == "publisher" && c.Owner == a.ID && c.Published)
}
func actorOf(c *gin.Context) actor { return c.MustGet("identity").(actor) }
func cookie(c *gin.Context, value string, age int) {
	c.SetSameSite(http.SameSiteStrictMode)
	secure := c.Request.TLS != nil || strings.HasPrefix(c.GetHeader("Origin"), "https://")
	c.SetCookie(cookieName, value, age, "/api/v1", "", secure, true)
}

type throttle struct {
	Bad   int
	Until time.Time
}

func (h *Hub) login(c *gin.Context) {
	var input struct {
		Secret string `json:"secret"`
	}
	if err := body(c, &input, 2048); err != nil {
		failure(c, err)
		return
	}
	key := sha256.Sum256([]byte(input.Secret))
	now := time.Now()
	h.auth.Lock()
	defer h.auth.Unlock()
	for k, v := range h.failures {
		if now.After(v.Until) {
			delete(h.failures, k)
		}
	}
	ip := c.ClientIP()
	stat := h.failures[ip]
	if stat.Bad >= 10 || len(h.failures) > 10000 {
		failure(c, &problem{429, "TOO_MANY_REQUESTS", "登录尝试过多，请稍后再试。"})
		return
	}
	if subtle.ConstantTimeCompare(key[:], h.admin[:]) != 1 {
		if stat.Bad == 0 {
			stat.Until = now.Add(time.Minute)
		}
		stat.Bad++
		h.failures[ip] = stat
		failure(c, &problem{401, "INVALID_CREDENTIALS", "管理员密钥不正确。"})
		return
	}
	delete(h.failures, ip)
	for k, v := range h.sessions {
		if now.After(v) {
			delete(h.sessions, k)
		}
	}
	if prev, e := c.Cookie(cookieName); e == nil {
		delete(h.sessions, digest([]byte(prev)))
	}
	if len(h.sessions) >= 256 {
		failure(c, &problem{429, "TOO_MANY_SESSIONS", "管理员会话过多，请先退出其他窗口的登录。"})
		return
	}
	value := token("session_")
	h.sessions[digest([]byte(value))] = now.Add(sessionLife)
	cookie(c, value, int(sessionLife.Seconds()))
	c.JSON(200, gin.H{"hub_id": h.ID, "role": "admin", "name": "管理员"})
}
func (h *Hub) logout(c *gin.Context) {
	if val, e := c.Cookie(cookieName); e == nil {
		h.auth.Lock()
		delete(h.sessions, digest([]byte(val)))
		h.auth.Unlock()
	}
	cookie(c, "", -1)
	c.Status(http.StatusNoContent)
}
func (h *Hub) browserSession(c *gin.Context) bool {
	val, e := c.Cookie(cookieName)
	if e != nil {
		return false
	}
	h.auth.Lock()
	defer h.auth.Unlock()
	return time.Now().Before(h.sessions[digest([]byte(val))])
}
func (h *Hub) authenticate(c *gin.Context) {
	if auth := c.GetHeader("Authorization"); auth != "" {
		raw, ok := strings.CutPrefix(auth, "Bearer ")
		if ok && len(raw) < 128 && strings.HasPrefix(raw, "lh_") {
			var key AccessKey
			if h.db.Where("digest = ? AND revoked_at = 0", digest([]byte(raw))).First(&key).Error == nil {
				c.Set("identity", actor{ID: key.ID, Role: key.Role, Name: key.Name})
				return
			}
		}
	} else if h.browserSession(c) {
		c.Set("identity", actor{ID: "admin", Role: "admin", Name: "管理员"})
		return
	}
	failure(c, &problem{401, "UNAUTHORIZED", "会话已失效或密钥不可用，请重新连接。"})
}
func (h *Hub) keys(c *gin.Context) {
	var keys []AccessKey
	if e := h.db.Order("created_at DESC, id DESC").Find(&keys).Error; e != nil {
		failure(c, e)
		return
	}
	c.JSON(200, gin.H{"keys": keys})
}
func (h *Hub) issueKey(c *gin.Context) {
	var input struct {
		Name string `json:"name"`
		Role string `json:"role"`
	}
	if err := body(c, &input, 4096); err != nil {
		failure(c, err)
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if !course.ValidText(input.Name, 120) || (input.Role != "reader" && input.Role != "publisher") {
		failure(c, invalid("请填写客户端名称并选择下载或发布权限。"))
		return
	}
	raw := token("lh_")
	data := AccessKey{ID: token("key_"), Name: input.Name, Role: input.Role, Prefix: raw[:11], Digest: digest([]byte(raw))}
	if err := h.db.Create(&data).Error; err != nil {
		failure(c, err)
		return
	}
	c.JSON(201, gin.H{"token": raw, "key": data})
}
func (h *Hub) revokeKey(c *gin.Context) {
	h.writes.Lock()
	defer h.writes.Unlock()
	res := h.db.Model(&AccessKey{}).Where("id = ? AND revoked_at = 0", c.Param("id")).Update("revoked_at", time.Now().Unix())
	if res.Error != nil {
		failure(c, res.Error)
		return
	}
	if res.RowsAffected != 1 {
		failure(c, &problem{404, "KEY_MISSING", "密钥不存在或已撤销。"})
		return
	}
	c.Status(204)
}
