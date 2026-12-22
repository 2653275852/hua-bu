package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func UserComfyBridges(w http.ResponseWriter, r *http.Request) {
	manageComfyBridges(w, r, "personal", "")
}
func AdminComfyBridges(w http.ResponseWriter, r *http.Request) {
	manageComfyBridges(w, r, "system", "system")
}

// 个人 Bridge 的归属始终从登录用户取得，不接受客户端传入 ownerID；系统级 Bridge 则由路由固定到 system 范围。
func manageComfyBridges(w http.ResponseWriter, r *http.Request, scope, ownerID string) {
	if scope == "personal" {
		user, ok := service.UserFromContext(r.Context())
		if !ok {
			FailWithStatus(w, http.StatusUnauthorized, "请先登录")
			return
		}
		ownerID = user.ID
	}
	if r.Method == http.MethodGet {
		items, err := service.ListComfyBridges(scope, ownerID)
		if err != nil {
			FailError(w, err)
			return
		}
		OK(w, items)
		return
	}
	var input struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input); err != nil {
		Fail(w, "Bridge 注册参数无效")
		return
	}
	item, err := service.RegisterComfyBridge(scope, ownerID, input.Name)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, item)
}

func UserDeleteComfyBridge(w http.ResponseWriter, r *http.Request, id string) {
	deleteComfyBridge(w, r, "personal", "", id)
}
func AdminDeleteComfyBridge(w http.ResponseWriter, r *http.Request, id string) {
	deleteComfyBridge(w, r, "system", "system", id)
}

func UserComfyBridgeInspect(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		FailWithStatus(w, http.StatusUnauthorized, "请先登录")
		return
	}
	inspectComfyBridge(w, r, "personal", user.ID)
}

func AdminComfyBridgeInspect(w http.ResponseWriter, r *http.Request) {
	inspectComfyBridge(w, r, "system", "system")
}

func inspectComfyBridge(w http.ResponseWriter, r *http.Request, scope, ownerID string) {
	var input service.ComfyBridgeInspectInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 96<<20)).Decode(&input); err != nil {
		Fail(w, "Bridge 工作流检查参数无效")
		return
	}
	result, err := service.InspectComfyBridge(r.Context(), scope, ownerID, input)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func deleteComfyBridge(w http.ResponseWriter, r *http.Request, scope, ownerID, id string) {
	if scope == "personal" {
		user, ok := service.UserFromContext(r.Context())
		if !ok {
			FailWithStatus(w, http.StatusUnauthorized, "请先登录")
			return
		}
		ownerID = user.ID
	}
	if err := service.DeleteComfyBridge(scope, ownerID, id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"deleted": true})
}

func BridgeComfyHeartbeat(w http.ResponseWriter, r *http.Request) {
	bridge, ok := authenticateComfyBridge(w, r)
	if !ok {
		return
	}
	var input struct {
		Capabilities map[string]any `json:"capabilities"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<20)).Decode(&input); err != nil {
		Fail(w, "Bridge 心跳参数无效")
		return
	}
	workers, err := service.HeartbeatComfyBridge(bridge, input.Capabilities)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]any{"accepted": true, "workers": workers})
}

func AdminSaveComfyBridgeWorkers(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		Workers []service.ComfyWorkerConfig `json:"workers"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&input); err != nil {
		Fail(w, "运行卡配置无效")
		return
	}
	bridge, err := service.SaveComfyBridgeWorkers("system", "system", id, input.Workers)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, bridge)
}

// Bridge 通过长轮询领取任务；结果清理确认也随下一次轮询提交，只有服务端确认租约后本地文件才可删除。
func BridgeComfyPoll(w http.ResponseWriter, r *http.Request) {
	bridge, ok := authenticateComfyBridge(w, r)
	if !ok {
		return
	}
	cleanupAcknowledged := false
	cleanupRequestID := strings.TrimSpace(r.URL.Query().Get("cleanupRequestId"))
	cleanupLeaseToken := strings.TrimSpace(r.URL.Query().Get("cleanupLeaseToken"))
	if cleanupRequestID != "" || cleanupLeaseToken != "" {
		if cleanupRequestID == "" || cleanupLeaseToken == "" {
			Fail(w, "Bridge 清理确认参数无效")
			return
		}
		var err error
		cleanupAcknowledged, err = service.ConfirmComfyBridgeResultCleanup(
			bridge,
			cleanupRequestID,
			cleanupLeaseToken,
		)
		if err != nil {
			if errors.Is(err, service.ErrComfyBridgeLeaseLost) {
				FailWithStatus(w, http.StatusConflict, err.Error())
				return
			}
			FailError(w, err)
			return
		}
	}
	queue := strings.TrimSpace(r.URL.Query().Get("queue"))
	if queue != "inspect" {
		queue = "execute"
	}
	supportedWorkflowIDs := r.URL.Query()["workflowId"]
	deadline := time.NewTimer(20 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		job, err := service.PollComfyBridge(bridge, queue, supportedWorkflowIDs)
		if err != nil {
			FailError(w, err)
			return
		}
		if job != nil || r.URL.Query().Get("wait") == "0" {
			OK(w, map[string]any{
				"request":             job,
				"cleanupAcknowledged": cleanupAcknowledged,
			})
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-deadline.C:
			OK(w, map[string]any{
				"request":             nil,
				"cleanupAcknowledged": cleanupAcknowledged,
			})
			return
		case <-ticker.C:
		}
	}
}

// Bridge 用租约令牌续期并保存恢复检查点；旧令牌被拒绝时，工作进程不能继续提交该任务。
func BridgeComfyLease(w http.ResponseWriter, r *http.Request) {
	bridge, ok := authenticateComfyBridge(w, r)
	if !ok {
		return
	}
	var input struct {
		RequestID  string         `json:"requestId"`
		LeaseToken string         `json:"leaseToken"`
		Checkpoint map[string]any `json:"checkpoint,omitempty"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&input); err != nil {
		Fail(w, "Bridge 租约参数无效")
		return
	}
	leaseExpiresAt, accepted, cancelled, err := service.RenewComfyBridgeLease(
		bridge,
		input.RequestID,
		input.LeaseToken,
		input.Checkpoint,
	)
	if err != nil {
		FailError(w, err)
		return
	}
	if !accepted && !cancelled {
		FailWithStatus(w, http.StatusConflict, "Bridge 请求租约已失效")
		return
	}
	OK(w, map[string]any{
		"accepted":       accepted,
		"cancelled":      cancelled,
		"leaseExpiresAt": leaseExpiresAt,
	})
}

// 结果必须匹配当前 Bridge 与任务租约，接收成功后 API 再推进对应工作流任务状态。
func BridgeComfyResult(w http.ResponseWriter, r *http.Request) {
	bridge, ok := authenticateComfyBridge(w, r)
	if !ok {
		return
	}
	var input struct {
		RequestID  string         `json:"requestId"`
		LeaseToken string         `json:"leaseToken"`
		Status     string         `json:"status"`
		Result     map[string]any `json:"result"`
		Error      string         `json:"error"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 129<<20)).Decode(&input); err != nil {
		Fail(w, "Bridge 结果参数无效")
		return
	}
	acknowledged, err := service.CompleteComfyBridge(
		bridge,
		input.RequestID,
		input.LeaseToken,
		input.Status,
		input.Result,
		input.Error,
	)
	if err != nil {
		if errors.Is(err, service.ErrComfyBridgeLeaseLost) {
			FailWithStatus(w, http.StatusConflict, err.Error())
			return
		}
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"acknowledged": acknowledged})
}

func authenticateComfyBridge(w http.ResponseWriter, r *http.Request) (model.ComfyBridge, bool) {
	token := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	bridge, err := service.AuthenticateComfyBridge(token)
	if err != nil {
		FailWithStatus(w, http.StatusUnauthorized, "Bridge Token 无效")
		return model.ComfyBridge{}, false
	}
	return bridge, true
}
