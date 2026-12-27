// Package webui serves the admin application from the same origin as the API.
package webui

import (
	"embed"
	"io/fs"
	"net/http"

	"github.com/gin-gonic/gin"
)

//go:embed all:static
var web embed.FS

func Mount(r *gin.Engine) {
	dir, _ := fs.Sub(web, "static/dist")
	r.GET("/", func(c *gin.Context) {
		index, e := fs.ReadFile(dir, "index.html")
		if e != nil {
			c.String(503, "管理前端尚未构建，请在项目根目录先执行 npm run build:admin。")
			return
		}
		c.Header("Cache-Control", "no-cache")
		c.Data(200, "text/html; charset=utf-8", index)
	})
	r.GET("/assets/*path", func(c *gin.Context) {
		name := "assets" + c.Param("path")
		if !fs.ValidPath(name) {
			c.Status(404)
			return
		}
		f, e := fs.Stat(dir, name)
		if e != nil || f.IsDir() {
			c.Status(404)
			return
		}
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.FileFromFS(name, http.FS(dir))
	})
}
