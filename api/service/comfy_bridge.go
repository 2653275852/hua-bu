package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"gorm.io/gorm"
)

const comfyBridgeLeaseDuration = 90 * time.Second
const comfyBridgeInspectTimeout = 30 * time.Second

var ErrComfyBridgeLeaseLost = repository.ErrComfyBridgeLeaseLost

type ComfyBridgeSummary struct {
	ID           string              `json:"id"`
	Name         string              `json:"name"`
	Online       bool                `json:"online"`
	Enabled      bool                `json:"enabled"`
	LastSeenAt   *time.Time          `json:"lastSeenAt,omitempty"`
	Capabilities map[string]any      `json:"capabilities,omitempty"`
	Workers      []ComfyWorkerConfig `json:"workers"`
}

type ComfyWorkerConfig struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	URL         string   `json:"url"`
	Enabled     bool     `json:"enabled"`
	WorkflowIDs []string `json:"workflowIds,omitempty"`
}

type ComfyBridgeRegistration struct {
	Bridge ComfyBridgeSummary `json:"bridge"`
	Token  string             `json:"token"`
}

type ComfyBridgeJob struct {
	ID             string         `json:"id"`
	Kind           string         `json:"kind"`
	TaskID         string         `json:"taskId,omitempty"`
	BridgeID       string         `json:"bridgeId"`
	Payload        map[string]any `json:"payload"`
	Checkpoint     map[string]any `json:"checkpoint,omitempty"`
	LeaseToken     string         `json:"leaseToken"`
	LeaseExpiresAt time.Time      `json:"leaseExpiresAt"`
	CreatedAt      time.Time      `json:"createdAt"`
}

type ComfyBridgeInspectInput struct {
	BridgeID     string         `json:"bridgeId"`
	WorkflowID   string         `json:"workflowId"`
	WorkflowJSON map[string]any `json:"workflowJson,omitempty"`
	Capability   string         `json:"capability"`
}

type ComfyBridgeInspectResult struct {
	WorkflowJSON  map[string]any               `json:"workflowJson"`
	WorkflowGraph map[string]any               `json:"workflowGraph,omitempty"`
	Fields        []model.WorkflowFieldMapping `json:"fields"`
}

// Token 只在注册响应中返回一次，数据库仅保存 SHA-256 摘要供后续认证。
func RegisterComfyBridge(scope, ownerID, name string) (ComfyBridgeRegistration, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 80 {
		return ComfyBridgeRegistration{}, errors.New("请填写 1～80 字的 Bridge 名称")
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return ComfyBridgeRegistration{}, err
	}
	token := hex.EncodeToString(secret)
	now := time.Now()
	bridge := model.ComfyBridge{ID: uuid.NewString(), OwnerScope: scope, OwnerID: ownerID, Name: name, TokenHash: comfyBridgeTokenHash(token), Enabled: true, CreatedAt: now, UpdatedAt: now}
	if err := repository.SaveComfyBridge(bridge); err != nil {
		return ComfyBridgeRegistration{}, err
	}
	return ComfyBridgeRegistration{Bridge: comfyBridgeSummary(bridge), Token: token}, nil
}

func ListComfyBridges(scope, ownerID string) ([]ComfyBridgeSummary, error) {
	bridges, err := repository.ListComfyBridges(scope, ownerID)
	if err != nil {
		return nil, err
	}
	result := make([]ComfyBridgeSummary, 0, len(bridges))
	for _, bridge := range bridges {
		result = append(result, comfyBridgeSummary(bridge))
	}
	return result, nil
}

func DeleteComfyBridge(scope, ownerID, id string) error {
	taskIDs, err := repository.DeleteComfyBridge(id, scope, ownerID)
	if err != nil {
		return err
	}
	for _, taskID := range taskIDs {
		if taskID == "" {
			continue
		}
		if err := finishWorkflowTask(taskID, "failed", nil, "Bridge 设备已删除"); err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			log.Printf("settle workflow task after deleting Comfy Bridge failed bridge=%s task=%s err=%v", id, taskID, err)
			continue
		}
		if _, err := repository.MarkComfyBridgeRequestCleanupReadyByTaskID(taskID); err != nil {
			log.Printf("mark deleted Comfy Bridge request cleanup failed bridge=%s task=%s err=%v", id, taskID, err)
		}
	}
	WakeVideoTaskPoller()
	return nil
}

func AuthenticateComfyBridge(token string) (model.ComfyBridge, error) {
	if len(token) != 64 {
		return model.ComfyBridge{}, errors.New("Bridge Token 无效")
	}
	bridge, err := repository.GetComfyBridgeByTokenHash(comfyBridgeTokenHash(token))
	if err != nil || !bridge.Enabled {
		return model.ComfyBridge{}, errors.New("Bridge Token 无效")
	}
	return bridge, nil
}

// 心跳更新在线时间与能力；若尚无管理员配置的运行卡，则从首次能力上报初始化默认 worker。
func HeartbeatComfyBridge(bridge model.ComfyBridge, capabilities map[string]any) ([]ComfyWorkerConfig, error) {
	data, err := json.Marshal(capabilities)
	if err != nil || len(data) > 16<<20 {
		return nil, errors.New("Bridge 能力信息过大或格式错误")
	}
	now := time.Now()
	bridge.LastSeenAt, bridge.CapabilitiesJSON, bridge.UpdatedAt = &now, string(data), now
	if err := repository.UpdateComfyBridgeHeartbeat(bridge); err != nil {
		return nil, err
	}
	workers := decodeComfyWorkers(bridge.WorkersJSON)
	if strings.TrimSpace(bridge.WorkersJSON) == "" {
		workers = workersFromCapabilities(capabilities)
		if len(workers) > 0 {
			encoded, _ := json.Marshal(workers)
			if err := repository.InitializeComfyBridgeWorkers(bridge.ID, string(encoded)); err != nil {
				return nil, err
			}
			current, err := repository.GetComfyBridge(bridge.ID)
			if err != nil {
				return nil, err
			}
			workers = decodeComfyWorkers(current.WorkersJSON)
		}
	}
	return workers, nil
}

func SaveComfyBridgeWorkers(scope, ownerID, bridgeID string, workers []ComfyWorkerConfig) (ComfyBridgeSummary, error) {
	bridge, err := repository.GetComfyBridge(bridgeID)
	if err != nil || bridge.OwnerScope != scope || bridge.OwnerID != ownerID {
		return ComfyBridgeSummary{}, gorm.ErrRecordNotFound
	}
	workers, err = normalizeComfyWorkers(workers)
	if err != nil {
		return ComfyBridgeSummary{}, err
	}
	encoded, _ := json.Marshal(workers)
	if err := repository.SaveComfyBridgeWorkers(bridgeID, scope, ownerID, string(encoded)); err != nil {
		return ComfyBridgeSummary{}, err
	}
	bridge.WorkersJSON, bridge.UpdatedAt = string(encoded), time.Now()
	return comfyBridgeSummary(bridge), nil
}

// 规范化运行卡并限制数量、URL 格式和 ID/地址唯一性，工作流白名单去空并去重。
func normalizeComfyWorkers(workers []ComfyWorkerConfig) ([]ComfyWorkerConfig, error) {
	if len(workers) > 32 {
		return nil, errors.New("每个 Bridge 最多配置 32 张运行卡")
	}
	result := make([]ComfyWorkerConfig, 0, len(workers))
	ids, addresses := map[string]bool{}, map[string]bool{}
	for _, worker := range workers {
		worker.ID = strings.TrimSpace(worker.ID)
		worker.Name = strings.TrimSpace(worker.Name)
		worker.URL = strings.TrimRight(strings.TrimSpace(worker.URL), "/")
		workflowIDs := make([]string, 0, len(worker.WorkflowIDs))
		seenWorkflowIDs := map[string]bool{}
		for _, workflowID := range worker.WorkflowIDs {
			workflowID = strings.TrimSpace(workflowID)
			if workflowID == "" || seenWorkflowIDs[workflowID] {
				continue
			}
			if len(workflowID) > 255 {
				return nil, fmt.Errorf("运行卡 %s 的工作流 ID 过长", worker.Name)
			}
			seenWorkflowIDs[workflowID] = true
			workflowIDs = append(workflowIDs, workflowID)
		}
		worker.WorkflowIDs = workflowIDs
		if worker.ID == "" {
			worker.ID = uuid.NewString()
		}
		if len(worker.ID) > 64 || worker.Name == "" || len(worker.Name) > 80 {
			return nil, errors.New("运行卡名称或 ID 无效")
		}
		parsed, err := url.Parse(worker.URL)
		if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil || len(worker.URL) > 2048 {
			return nil, fmt.Errorf("运行卡 %s 的 ComfyUI 地址无效", worker.Name)
		}
		if ids[worker.ID] || addresses[worker.URL] {
			return nil, errors.New("运行卡 ID 和 ComfyUI 地址不能重复")
		}
		ids[worker.ID], addresses[worker.URL] = true, true
		result = append(result, worker)
	}
	return result, nil
}

func decodeComfyWorkers(raw string) []ComfyWorkerConfig {
	var workers []ComfyWorkerConfig
	if json.Unmarshal([]byte(raw), &workers) != nil {
		return nil
	}
	return workers
}

func workersFromCapabilities(capabilities map[string]any) []ComfyWorkerConfig {
	if raw, ok := capabilities["workers"]; ok {
		data, _ := json.Marshal(raw)
		var workers []ComfyWorkerConfig
		if json.Unmarshal(data, &workers) == nil {
			if normalized, err := normalizeComfyWorkers(workers); err == nil && len(normalized) > 0 {
				return normalized
			}
		}
	}
	address, _ := capabilities["comfyUrl"].(string)
	if address == "" {
		return nil
	}
	workers, err := normalizeComfyWorkers([]ComfyWorkerConfig{{ID: "default", Name: "默认运行卡", URL: address, Enabled: true}})
	if err != nil {
		return nil
	}
	return workers
}

// 每次领取生成新 fencing token；worker 只能凭此令牌续租和回传，旧 worker 的迟到结果会被拒绝。
func PollComfyBridge(bridge model.ComfyBridge, queue string, supportedWorkflowIDs []string) (*ComfyBridgeJob, error) {
	if queue != "inspect" {
		queue = "execute"
	}
	if queue == "execute" {
		if _, err := expireComfyBridgeRequests(bridge.ID); err != nil {
			return nil, err
		}
	}
	leaseToken := uuid.NewString()
	leaseExpiresAt := time.Now().Add(comfyBridgeLeaseDuration)
	request, err := repository.ClaimComfyBridgeRequest(
		bridge.ID,
		queue,
		leaseToken,
		leaseExpiresAt,
		supportedWorkflowIDs...,
	)
	if err != nil || request == nil {
		return nil, err
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(request.PayloadJSON), &payload); err != nil {
		return nil, err
	}
	var checkpoint map[string]any
	if request.CheckpointJSON != "" {
		if err := json.Unmarshal([]byte(request.CheckpointJSON), &checkpoint); err != nil {
			return nil, err
		}
	}
	return &ComfyBridgeJob{
		ID:             request.ID,
		Kind:           request.Kind,
		TaskID:         request.TaskID,
		BridgeID:       bridge.ID,
		Payload:        payload,
		Checkpoint:     checkpoint,
		LeaseToken:     leaseToken,
		LeaseExpiresAt: leaseExpiresAt,
		CreatedAt:      request.CreatedAt,
	}, nil
}

func expireComfyBridgeRequests(bridgeID string) (bool, error) {
	taskIDs, hasActive, err := repository.ExpireComfyBridgeRequests(bridgeID)
	if err != nil {
		return false, err
	}
	for _, taskID := range taskIDs {
		if taskID == "" {
			continue
		}
		if err := finishWorkflowTask(taskID, "failed", nil, "Bridge 请求超时"); err != nil {
			log.Printf("settle expired Comfy Bridge task failed bridge=%s task=%s err=%v", bridgeID, taskID, err)
			continue
		}
		if _, err := repository.MarkComfyBridgeRequestCleanupReadyByTaskID(taskID); err != nil {
			log.Printf("mark expired Comfy Bridge request cleanup failed bridge=%s task=%s err=%v", bridgeID, taskID, err)
		}
	}
	if len(taskIDs) > 0 {
		WakeVideoTaskPoller()
	}
	return hasActive, nil
}

// checkpoint 用于恢复本地排队/运行状态；只有当前 Bridge 与租约令牌匹配时才能更新。
func RenewComfyBridgeLease(bridge model.ComfyBridge, requestID, leaseToken string, checkpoint map[string]any) (time.Time, bool, bool, error) {
	requestID = strings.TrimSpace(requestID)
	leaseToken = strings.TrimSpace(leaseToken)
	if requestID == "" || leaseToken == "" {
		return time.Time{}, false, false, errors.New("Bridge 租约参数无效")
	}
	var checkpointJSON *string
	if checkpoint != nil {
		encoded, err := json.Marshal(checkpoint)
		if err != nil || len(encoded) > 64<<10 {
			return time.Time{}, false, false, errors.New("Bridge 检查点过大或格式错误")
		}
		value := string(encoded)
		checkpointJSON = &value
	}
	leaseExpiresAt := time.Now().Add(comfyBridgeLeaseDuration)
	accepted, err := repository.UpdateComfyBridgeLease(
		requestID,
		bridge.ID,
		leaseToken,
		leaseExpiresAt,
		checkpointJSON,
	)
	if err != nil || accepted {
		return leaseExpiresAt, accepted, false, err
	}
	request, err := repository.GetComfyBridgeRequest(requestID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return leaseExpiresAt, false, true, nil
	}
	if err != nil {
		return time.Time{}, false, false, err
	}
	owned := request.BridgeID == bridge.ID && request.OwnerScope == bridge.OwnerScope && request.OwnerID == bridge.OwnerID
	cancelled := owned && request.Kind == "video" && (request.Status == "failed" ||
		(request.Status == "claimed" && !request.ExpiresAt.After(time.Now())))
	return leaseExpiresAt, false, cancelled, nil
}

// 校验产物并写回工作流终态；检查用途的 inspect 请求只返回解析结果，不关联业务生成任务。
func CompleteComfyBridge(bridge model.ComfyBridge, requestID, leaseToken, status string, result map[string]any, failure string) (bool, error) {
	if status != "succeeded" && status != "failed" {
		return false, errors.New("Bridge 结果状态无效")
	}
	requestID = strings.TrimSpace(requestID)
	leaseToken = strings.TrimSpace(leaseToken)
	if requestID == "" || leaseToken == "" {
		return false, errors.New("Bridge 请求租约无效")
	}
	encoded, err := json.Marshal(result)
	if err != nil || len(encoded) > 128<<20 {
		return false, errors.New("Bridge 结果过大或格式错误")
	}
	request, err := repository.GetComfyBridgeRequest(requestID)
	if err != nil {
		return false, err
	}
	if request.BridgeID != bridge.ID || request.OwnerScope != bridge.OwnerScope || request.OwnerID != bridge.OwnerID {
		return false, fmt.Errorf("%w：请求不存在或无权回传", ErrComfyBridgeLeaseLost)
	}
	var urls []string
	if status == "succeeded" && request.Kind != "inspect_workflow" {
		urls, err = workflowResultURLs(string(encoded))
		if err != nil {
			status, failure = "failed", err.Error()
		}
	}
	accepted, err := repository.CompleteComfyBridgeRequest(
		requestID,
		bridge.ID,
		leaseToken,
		status,
		string(encoded),
		failure,
	)
	if err != nil || !accepted {
		return false, err
	}
	if request.TaskID == "" {
		return true, nil
	}
	if status == "succeeded" {
		if len(urls) == 0 {
			return false, errors.New("Bridge 成功结果缺少产物")
		}
		if err := finishWorkflowTask(request.TaskID, "completed", urls, ""); err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return false, err
		}
	} else if err := finishWorkflowTask(request.TaskID, "failed", nil, failure); err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return false, err
	}
	return true, nil
}

func ConfirmComfyBridgeResultCleanup(
	bridge model.ComfyBridge,
	requestID, leaseToken string,
) (bool, error) {
	requestID = strings.TrimSpace(requestID)
	leaseToken = strings.TrimSpace(leaseToken)
	if requestID == "" || leaseToken == "" {
		return false, errors.New("Bridge 清理确认参数无效")
	}
	confirmed, err := repository.ConfirmComfyBridgeRequestCleanup(
		requestID,
		bridge.ID,
		leaseToken,
	)
	if err == nil && confirmed {
		WakeVideoTaskPoller()
	}
	return confirmed, err
}

// 工作流检查通过同一 Bridge 队列执行，但使用短超时且不创建用户生成任务。
func InspectComfyBridge(ctx context.Context, scope, ownerID string, input ComfyBridgeInspectInput) (ComfyBridgeInspectResult, error) {
	input.BridgeID = strings.TrimSpace(input.BridgeID)
	input.WorkflowID = strings.TrimSpace(input.WorkflowID)
	input.Capability = strings.TrimSpace(input.Capability)
	if input.BridgeID == "" || input.WorkflowID == "" {
		return ComfyBridgeInspectResult{}, errors.New("Bridge 和工作流 ID 不能为空")
	}
	if input.Capability != "image" && input.Capability != "video" && input.Capability != "audio" {
		return ComfyBridgeInspectResult{}, errors.New("工作流用途无效")
	}
	payload := map[string]any{"workflowId": input.WorkflowID, "capability": input.Capability}
	if len(input.WorkflowJSON) > 0 {
		payload["workflowJson"] = input.WorkflowJSON
	}
	request, err := QueueComfyBridge(scope, ownerID, input.BridgeID, "", "inspect_workflow", payload)
	if err != nil {
		return ComfyBridgeInspectResult{}, err
	}
	defer func() {
		if err := repository.DeleteComfyBridgeInspectRequest(request.ID); err != nil {
			log.Printf("delete Comfy Bridge inspect request failed id=%s err=%v", request.ID, err)
		}
	}()
	ticker := time.NewTicker(200 * time.Millisecond)
	defer ticker.Stop()
	timeout := time.NewTimer(comfyBridgeInspectTimeout)
	defer timeout.Stop()
	for {
		current, err := repository.GetComfyBridgeRequest(request.ID)
		if err != nil {
			return ComfyBridgeInspectResult{}, err
		}
		switch current.Status {
		case "succeeded":
			var result ComfyBridgeInspectResult
			if err := json.Unmarshal([]byte(current.ResultJSON), &result); err != nil || len(result.WorkflowJSON) == 0 {
				return ComfyBridgeInspectResult{}, errors.New("Bridge 返回的工作流检查结果无效")
			}
			return result, nil
		case "failed":
			return ComfyBridgeInspectResult{}, errors.New(firstNonEmpty(current.Error, "Bridge 检查工作流失败"))
		}
		select {
		case <-ctx.Done():
			return ComfyBridgeInspectResult{}, ctx.Err()
		case <-timeout.C:
			return ComfyBridgeInspectResult{}, errors.New("Bridge 检查工作流超时")
		case <-ticker.C:
		}
	}
}

// 入队前同时检查归属、启用状态与最近心跳，避免把工作流任务挂到离线或其他用户的设备。
func QueueComfyBridge(scope, ownerID, bridgeID, taskID, kind string, payload map[string]any) (model.ComfyBridgeRequest, error) {
	bridge, err := repository.GetComfyBridge(bridgeID)
	if err != nil || !bridge.Enabled || bridge.OwnerScope != scope || bridge.OwnerID != ownerID {
		return model.ComfyBridgeRequest{}, errors.New("Bridge 不存在或无权使用")
	}
	if bridge.LastSeenAt == nil || time.Since(*bridge.LastSeenAt) >= 90*time.Second {
		return model.ComfyBridgeRequest{}, errors.New("Bridge 当前离线，请先启动本机程序")
	}
	encoded, err := json.Marshal(payload)
	if err != nil || len(encoded) > 96<<20 {
		return model.ComfyBridgeRequest{}, errors.New("Bridge 请求过大或格式错误")
	}
	now := time.Now()
	expiresAt := now.Add(workflowTaskTimeout)
	if kind == "inspect_workflow" {
		expiresAt = now.Add(comfyBridgeInspectTimeout)
	}
	request := model.ComfyBridgeRequest{ID: uuid.NewString(), BridgeID: bridgeID, OwnerScope: scope, OwnerID: ownerID, TaskID: taskID, Kind: kind, Status: "pending", PayloadJSON: string(encoded), ExpiresAt: expiresAt, CreatedAt: now, UpdatedAt: now}
	request.WorkflowID, _ = payload["workflowId"].(string)
	request.WorkflowID = strings.TrimSpace(request.WorkflowID)
	if err := repository.SaveComfyBridgeRequest(request); err != nil {
		return model.ComfyBridgeRequest{}, err
	}
	if taskID != "" {
		WakeVideoTaskPoller()
	}
	return request, nil
}

func comfyBridgeSummary(bridge model.ComfyBridge) ComfyBridgeSummary {
	summary := ComfyBridgeSummary{ID: bridge.ID, Name: bridge.Name, Enabled: bridge.Enabled, LastSeenAt: bridge.LastSeenAt, Online: bridge.Enabled && bridge.LastSeenAt != nil && time.Since(*bridge.LastSeenAt) < 90*time.Second}
	summary.Workers = decodeComfyWorkers(bridge.WorkersJSON)
	if bridge.CapabilitiesJSON != "" {
		_ = json.Unmarshal([]byte(bridge.CapabilitiesJSON), &summary.Capabilities)
	}
	return summary
}

func comfyBridgeTokenHash(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}
