package handler

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/config"
	"errors"
	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/service"
	"net/http"
	"strings"
	"time"
)

func canvasSessionID(r *http.Request) (string, error) {
	claims, err := service.ParseToken(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	if err != nil {
		return "", repository.ErrSessionReplaced
	}
	return claims.ID, nil
}

// 将登录失效、编辑页被接管和画布版本冲突映射为前端可识别的状态码，便于前端保留本地草稿并停止覆盖写入。
func failCanvasWrite(w http.ResponseWriter, err error) {
	var protected repository.CanvasWriteError
	if errors.As(err, &protected) {
		status := http.StatusLocked
		if protected.Code == "SESSION_REPLACED" {
			status = http.StatusUnauthorized
		}
		writeJSONWithStatus(w, status, response{Code: 1, Msg: protected.Message, Data: map[string]string{"validationCode": protected.Code}})
		return
	}
	if errors.Is(err, repository.ErrCanvasProjectConflict) {
		writeJSONWithStatus(w, http.StatusConflict, response{Code: 1, Msg: err.Error(), Data: map[string]string{"validationCode": "CANVAS_REVISION_CONFLICT"}})
		return
	}
	FailError(w, err)
}

func CanvasEditorLease(w http.ResponseWriter, r *http.Request) {
	if !config.Cfg.CanvasEditProtection {
		// 兼容仍打开的旧页面；关闭保护时不创建编辑租约，也不启动续租计时。
		OK(w, map[string]any{"enabled": false, "generation": 0, "expiresAt": time.Now().Add(24*time.Hour).UnixMilli(), "serverNow": time.Now().UnixMilli()})
		return
	}
	var input struct {
		ProjectID  string
		EditorID   string
		Action     string
		Generation uint64
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input) != nil || len(input.ProjectID) == 0 || len(input.ProjectID) > 191 || len(input.EditorID) == 0 || len(input.EditorID) > 80 {
		Fail(w, "画布编辑参数无效")
		return
	}
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		failCanvasWrite(w, repository.ErrSessionReplaced)
		return
	}
	session, err := canvasSessionID(r)
	if err != nil {
		failCanvasWrite(w, err)
		return
	}
	lease, err := repository.UpdateCanvasEditLease(user.ID, input.ProjectID, session, input.EditorID, input.Action, input.Generation)
	if err != nil {
		failCanvasWrite(w, err)
		return
	}
	OK(w, map[string]any{"generation": lease.Generation, "expiresAt": lease.ExpiresAt, "serverNow": time.Now().UnixMilli()})
}
