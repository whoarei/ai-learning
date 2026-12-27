// Learning Hub is a self-hosted, single-process library. One instance per
// data directory. Build the admin SPA before compiling this binary.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/goccy/go-yaml"
	"learning.studio/hub/internal/hub"
)

type settings struct {
	Address string `yaml:"address"`
	Data    string `yaml:"data_dir"`
	Cert    string `yaml:"tls_cert"`
	Key     string `yaml:"tls_key"`
}

func getenv(name, fallback string) string {
	if s := os.Getenv(name); s != "" {
		return s
	}
	return fallback
}

func run() error {
	var cfg settings
	var file string
	flag.StringVar(&file, "config", "", "optional YAML file")
	flag.StringVar(&cfg.Address, "addr", "", "listen address (default 127.0.0.1:8787)")
	flag.StringVar(&cfg.Data, "data", "", "private storage directory")
	flag.StringVar(&cfg.Cert, "tls-cert", "", "HTTPS certificate file")
	flag.StringVar(&cfg.Key, "tls-key", "", "HTTPS private key file")
	flag.Parse()
	base := settings{Address: "127.0.0.1:8787"}
	if dir := os.Getenv("LOCALAPPDATA"); dir != "" {
		base.Data = filepath.Join(dir, "LearningHub")
	} else {
		base.Data = "./data"
	}
	if file != "" {
		bytes, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		if err = yaml.UnmarshalWithOptions(bytes, &base, yaml.Strict()); err != nil {
			return err
		}
	}
	if cfg.Address == "" {
		cfg.Address = getenv("LEARNING_HUB_ADDR", base.Address)
	}
	if cfg.Data == "" {
		cfg.Data = getenv("LEARNING_HUB_DATA", base.Data)
	}
	if cfg.Cert == "" {
		cfg.Cert = getenv("LEARNING_HUB_TLS_CERT", base.Cert)
	}
	if cfg.Key == "" {
		cfg.Key = getenv("LEARNING_HUB_TLS_KEY", base.Key)
	}
	if (cfg.Cert == "") != (cfg.Key == "") {
		return errors.New("请同时配置 TLS 证书和私钥")
	}
	if cfg.Data == "" || cfg.Address == "" {
		return errors.New("需要地址和数据目录")
	}
	root, err := filepath.Abs(cfg.Data)
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", cfg.Address)
	if err != nil {
		return err
	}
	defer ln.Close()
	secret := os.Getenv("LEARNING_HUB_ADMIN_TOKEN")
	h, err := hub.Open(root, secret)
	if err != nil {
		return err
	}
	defer h.Close()
	gin.SetMode(gin.ReleaseMode)
	srv := &http.Server{Handler: h.Router(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 90 * time.Second, IdleTimeout: 75 * time.Second, MaxHeaderBytes: 32 << 10}
	proto := "http"
	if cfg.Cert != "" {
		proto = "https"
	}
	fmt.Printf("Learning Hub 0.2.0\nLISTEN %s://%s\n", proto, ln.Addr())
	if secret == "" {
		fmt.Printf("管理员密钥在 %s\n", filepath.Join(root, "admin-key.txt"))
	} else {
		fmt.Println("管理员密钥由环境变量提供。")
	}
	if proto == "http" && !ln.Addr().(*net.TCPAddr).IP.IsLoopback() {
		fmt.Println("请通过 HTTPS 反向代理访问，避免向不受信任的网络开放 HTTP 端口。")
	}
	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	done := make(chan error, 1)
	go func() {
		if cfg.Cert != "" {
			done <- srv.ServeTLS(ln, cfg.Cert, cfg.Key)
		} else {
			done <- srv.Serve(ln)
		}
	}()
	select {
	case err = <-done:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-stop.Done():
		ctx, finish := context.WithTimeout(context.Background(), 10*time.Second)
		defer finish()
		return srv.Shutdown(ctx)
	}
}
func main() {
	if e := run(); e != nil {
		log.Fatal(e)
	}
}
