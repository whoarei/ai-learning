package hub

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"learning.studio/hub/internal/course"
	_ "modernc.org/sqlite"
)

const MaxRequest = course.MaxSize + (128 << 10)

type Course struct {
	ID            string   `gorm:"primaryKey" json:"id"`
	Owner         string   `json:"-"`
	Title         string   `json:"title"`
	Goal          string   `json:"goal"`
	Category      string   `json:"category"`
	Tags          []string `gorm:"serializer:json" json:"tags"`
	Version       string   `json:"version"`
	Note          string   `json:"note"`
	SHA256        string   `json:"sha256"`
	Bytes         int      `json:"bytes"`
	LessonCount   int      `json:"lesson_count"`
	QuestionCount int      `json:"question_count"`
	TestCount     int      `json:"test_count"`
	Minutes       int      `json:"minutes"`
	Published     bool     `json:"published"`
	VersionCount  int      `json:"version_count"`
	Downloads     int64    `json:"downloads"`
	UpdatedAt     int64    `gorm:"autoUpdateTime:false" json:"updated_at"`
	CanPublish    bool     `gorm:"-" json:"can_publish"`
}

type Release struct {
	CourseID     string   `gorm:"primaryKey" json:"course_id"`
	Version      string   `gorm:"primaryKey" json:"version"`
	Number       int64    `json:"-"`
	Title        string   `json:"title"`
	Note         string   `json:"note"`
	SHA256       string   `json:"sha256"`
	Bytes        int      `json:"bytes"`
	LessonKeys   []string `gorm:"serializer:json" json:"lesson_keys"`
	LessonTitles []string `gorm:"serializer:json" json:"lesson_titles"`
	CreatedAt    int64    `json:"created_at"`
}

type AccessKey struct {
	ID        string `gorm:"primaryKey" json:"id"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Prefix    string `json:"prefix"`
	Digest    string `gorm:"uniqueIndex" json:"-"`
	CreatedAt int64  `json:"created_at"`
	RevokedAt int64  `json:"revoked_at"`
}

type instance struct {
	Slot int `gorm:"primaryKey;autoIncrement:false"`
	ID   string
}

type Hub struct {
	db       *gorm.DB
	dir      string
	admin    [sha256.Size]byte
	ID       string
	schema   *jsonschema.Schema
	writes   sync.Mutex
	auth     sync.Mutex
	sessions map[string]time.Time
	failures map[string]throttle
}

func token(prefix string) string {
	raw := make([]byte, 32)
	rand.Read(raw)
	return prefix + base64.RawURLEncoding.EncodeToString(raw)
}
func digest(data []byte) string {
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}

// Bootstrap lives outside the executable. Do not log credentials or return the
// admin secret to the browser. Only the operator reads the first-run file.
func adminSecret(dir, supplied string) (string, error) {
	if supplied != "" {
		if len(strings.TrimSpace(supplied)) < 24 || len(supplied) > 512 {
			return "", errors.New("管理员密钥长度必须为 24–512 字节")
		}
		return supplied, nil
	}
	file := filepath.Join(dir, "admin-key.txt")
	b, e := os.ReadFile(file)
	if e == nil {
		key := strings.TrimSpace(string(b))
		if len(key) < 24 || len(key) > 512 {
			return "", errors.New("管理员密钥文件无效")
		}
		return key, nil
	}
	if !errors.Is(e, os.ErrNotExist) {
		return "", e
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "", err
	}
	raw := token("admin_")
	_, err = fmt.Fprintln(f, raw)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return raw, err
}

func Open(dir, secret string) (*Hub, error) {
	if err := os.MkdirAll(filepath.Join(dir, "packs"), 0700); err != nil {
		return nil, err
	}
	key, err := adminSecret(dir, secret)
	if err != nil {
		return nil, err
	}
	schema, err := course.Schema()
	if err != nil {
		return nil, err
	}
	db, err := gorm.Open(sqlite.New(sqlite.Config{DriverName: "sqlite", DSN: filepath.Join(dir, "hub.sqlite3")}), &gorm.Config{
		Logger:               logger.Default.LogMode(logger.Silent),
		DisableAutomaticPing: false,
	})
	if err != nil {
		return nil, err
	}
	pool, err := db.DB()
	if err != nil {
		return nil, err
	}
	pool.SetMaxOpenConns(1)
	pool.SetMaxIdleConns(1)
	ready := false
	defer func() {
		if !ready {
			pool.Close()
		}
	}()
	if err = db.Exec("PRAGMA busy_timeout = 5000").Error; err != nil {
		return nil, err
	}
	if err = db.AutoMigrate(&Course{}, &Release{}, &AccessKey{}, &instance{}); err != nil {
		return nil, err
	}
	var row instance
	if err = db.Where("slot = ?", 1).Attrs(instance{Slot: 1, ID: token("hub_")}).FirstOrCreate(&row).Error; err != nil {
		return nil, err
	}
	ready = true
	return &Hub{db: db, dir: dir, admin: sha256.Sum256([]byte(key)), ID: row.ID, schema: schema, sessions: make(map[string]time.Time), failures: make(map[string]throttle)}, nil
}
func (h *Hub) Close() error {
	pool, e := h.db.DB()
	if e != nil {
		return e
	}
	return pool.Close()
}
func (h *Hub) path(sum string) string { return filepath.Join(h.dir, "packs", sum+".json") }

// The path derives only from a server-computed digest. A failed SQL commit
// may orphan a blob but cannot make a half-written package discoverable.
func (h *Hub) persist(sum string, raw []byte) error {
	dst := h.path(sum)
	if prior, err := os.ReadFile(dst); err == nil {
		if digest(prior) != sum {
			return errors.New("existing file is damaged")
		}
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(dst), ".pack-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	if ce := f.Close(); err == nil {
		err = ce
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), dst)
}
