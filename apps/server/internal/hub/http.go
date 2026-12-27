package hub

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	"learning.studio/hub/internal/course"
	"learning.studio/hub/internal/webui"
)

type problem struct {
	status        int
	code, message string
}

func (p *problem) Error() string   { return p.message }
func invalid(message string) error { return &problem{400, "INVALID_INPUT", message} }
func denied() error                { return &problem{403, "FORBIDDEN", "当前密钥无权执行该操作。"} }
func missing() error               { return &problem{404, "NOT_FOUND", "课程或版本不存在，或已下架。"} }
func failure(c *gin.Context, e error) {
	var p *problem
	if !errors.As(e, &p) {
		p = &problem{500, "STORAGE_ERROR", "服务暂时无法完成读写，请稍后重试。"}
	}
	c.AbortWithStatusJSON(p.status, gin.H{"code": p.code, "message": p.message})
}
func body(c *gin.Context, v any, limit int64) error {
	if c.ContentType() != "application/json" {
		return &problem{415, "JSON_REQUIRED", "请使用 application/json。"}
	}
	data, e := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, limit))
	if e != nil {
		return &problem{413, "SIZE_LIMIT", "请求超过允许的大小。"}
	}
	if _, e = course.Decode(data); e != nil {
		return invalid("JSON 内容无效，或存在重复字段。")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(v); err != nil {
		return invalid("请求包含未定义字段或格式错误。")
	}
	return nil
}

func headers(c *gin.Context) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Frame-Options", "DENY")
	c.Header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
}
func (h *Hub) apiHeaders(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Header("X-Hub-Id", h.ID)
	if c.Request.Method == "GET" {
		return
	}
	if origin := c.GetHeader("Origin"); origin != "" {
		u, e := url.Parse(origin)
		if e != nil || !strings.EqualFold(u.Host, c.Request.Host) || (u.Scheme != "https" && u.Scheme != "http") {
			failure(c, denied())
			return
		}
	}
	if c.GetHeader("X-Learning-Hub") != "1" && !strings.HasPrefix(c.GetHeader("Authorization"), "Bearer ") {
		failure(c, denied())
		return
	}
}

func (h *Hub) Router() *gin.Engine {
	r := gin.New()
	r.RedirectTrailingSlash = false
	r.SetTrustedProxies(nil)
	r.Use(headers, gin.CustomRecoveryWithWriter(io.Discard, func(c *gin.Context, _ any) { failure(c, errors.New("request failed")) }))
	r.GET("/healthz", func(c *gin.Context) { c.JSON(200, gin.H{"ok": true}) })
	api := r.Group("/api/v1", h.apiHeaders)
	api.POST("/session", h.login)
	api.GET("/session", func(c *gin.Context) {
		if !h.browserSession(c) {
			c.Status(http.StatusNoContent)
			return
		}
		c.JSON(200, gin.H{"hub_id": h.ID, "role": "admin", "name": "管理员", "key_id": "admin"})
	})
	api.DELETE("/session", h.logout)
	auth := api.Group("", h.authenticate)
	auth.GET("/me", func(c *gin.Context) {
		a := actorOf(c)
		c.JSON(200, gin.H{"hub_id": h.ID, "role": a.Role, "name": a.Name, "key_id": a.ID})
	})
	auth.GET("/courses", h.list)
	auth.GET("/courses/:id", h.detail)
	auth.PUT("/courses/:id/versions/:version", h.publish)
	auth.GET("/courses/:id/versions/:version/download", h.download)
	admin := auth.Group("", func(c *gin.Context) {
		if !actorOf(c).admin() {
			failure(c, denied())
		}
	})
	admin.PATCH("/courses/:id", h.patch)
	admin.GET("/keys", h.keys)
	admin.POST("/keys", h.issueKey)
	admin.DELETE("/keys/:id", h.revokeKey)
	webui.Mount(r)
	r.NoRoute(func(c *gin.Context) { failure(c, &problem{404, "NOT_FOUND", "没有此路径。"}) })
	return r
}
