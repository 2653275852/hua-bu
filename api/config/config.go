// Package config 加载 API 环境配置，解析容器内的存储路径，并确保 JWT 密钥不是公开默认值。
package config

import (
	"crypto/rand"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"
)

// Config 保存 API 进程使用的环境变量配置。
type Config struct {
	PreserveConfiguredChannels bool   `env:"PRESERVE_CONFIGURED_CHANNELS" envDefault:"false"`
	Port                       string `env:"PORT" envDefault:"7401"`
	BindAddress                string `env:"BIND_ADDRESS" envDefault:"127.0.0.1"`
	AdminUsername              string `env:"ADMIN_USERNAME" envDefault:"admin"`
	AdminPassword              string `env:"ADMIN_PASSWORD" envDefault:"infinite-canvas"`
	JWTSecret                  string `env:"JWT_SECRET" envDefault:"infinite-canvas"`
	JWTExpireHours             int    `env:"JWT_EXPIRE_HOURS" envDefault:"168"`
	StorageDriver              string `env:"STORAGE_DRIVER" envDefault:"sqlite"`
	DatabaseDSN                string `env:"DATABASE_DSN" envDefault:"data/infinite-canvas.db"`
	LinuxDoAuthorizeURL        string `env:"LINUX_DO_AUTHORIZE_URL" envDefault:"https://connect.linux.do/oauth2/authorize"`
	LinuxDoTokenURL            string `env:"LINUX_DO_TOKEN_URL" envDefault:"https://connect.linux.do/oauth2/token"`
	LinuxDoUserInfoURL         string `env:"LINUX_DO_USERINFO_URL" envDefault:"https://connect.linux.do/api/user"`
	AILogDir                   string `env:"AI_LOG_DIR" envDefault:"data/logs/ai-calls"`
	DeepSeekAPIKey             string `env:"DEEPSEEK_API_KEY"`
	GrsaiAPIKey                string `env:"GRSAI_API_KEY"`
	EdgeTTSBaseURL             string `env:"EDGE_TTS_BASE_URL"`
	EdgeTTSAPIKey              string `env:"EDGE_TTS_API_KEY"`
	IndexTTS2BaseURL           string `env:"INDEXTTS2_BASE_URL"`
	PromptLibraryEnabled       bool   `env:"PROMPT_LIBRARY_ENABLED" envDefault:"false"`
	CanvasEditProtection       bool   `env:"CANVAS_EDIT_PROTECTION" envDefault:"false"`
	H3ComfyBridgeID            string `env:"H3_COMFY_BRIDGE_ID"`
	ComfyBridgeOutputBaseURL   string `env:"COMFY_BRIDGE_OUTPUT_BASE_URL" envDefault:"http://127.0.0.1:7203"`
}

// Cfg 是由 Load 初始化并供 API 各层读取的进程级配置。
var Cfg Config

// Load 读取可执行文件旁的 .env 和进程环境变量，并完成运行时配置校正。
func Load() error {
	// Load the .env next to the executable so the API behaves the same
	// regardless of the directory from which it was started.
	if executable, err := os.Executable(); err == nil {
		_ = loadEnvFile(filepath.Join(filepath.Dir(executable), ".env"))
	} else {
		_ = godotenv.Overload()
	}
	if err := env.Parse(&Cfg); err != nil {
		return err
	}
	normalizeDockerSQLiteDSN("/app/data")
	if strings.TrimSpace(Cfg.JWTSecret) == "" || Cfg.JWTSecret == "infinite-canvas" {
		secret, err := randomSecret()
		if err != nil {
			return err
		}
		Cfg.JWTSecret = secret
	}
	return nil
}

func loadEnvFile(path string) error {
	content, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	values, err := godotenv.Unmarshal(strings.TrimPrefix(string(content), "\uFEFF"))
	if err != nil {
		return err
	}
	for key, value := range values {
		if err := os.Setenv(key, value); err != nil {
			return err
		}
	}
	return nil
}

// normalizeDockerSQLiteDSN 仅在容器挂载目录存在时，将默认 data/... 相对路径改到挂载位置；
// 其他驱动、SQLite URI、绝对路径和 DSN 查询参数都保持原样。
func normalizeDockerSQLiteDSN(appDataDir string) {
	driver := strings.ToLower(strings.TrimSpace(Cfg.StorageDriver))
	if driver != "" && driver != "sqlite" {
		return
	}
	dsn := strings.TrimSpace(Cfg.DatabaseDSN)
	if dsn == "" || dsn == ":memory:" || strings.HasPrefix(dsn, "file:") {
		return
	}
	pathPart, suffix := dsn, ""
	if index := strings.Index(dsn, "?"); index >= 0 {
		pathPart = dsn[:index]
		suffix = dsn[index:]
	}
	if filepath.IsAbs(pathPart) {
		return
	}
	slashPath := filepath.ToSlash(pathPart)
	if slashPath != "data" && !strings.HasPrefix(slashPath, "data/") {
		return
	}
	if _, err := os.Stat(appDataDir); err != nil {
		return
	}
	Cfg.DatabaseDSN = filepath.Join(filepath.Dir(appDataDir), filepath.FromSlash(slashPath)) + suffix
}

func randomSecret() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
