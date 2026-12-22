package handler

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"

	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/service"
)

func UserCanvasProjects(w http.ResponseWriter, r *http.Request) {
	var projects []json.RawMessage
	var err error
	if r.URL.Query().Get("summary") == "1" {
		projects, err = service.CurrentUserCanvasProjectSummaries(r.Context())
	} else {
		projects, err = service.CurrentUserCanvasProjects(r.Context())
	}
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, projects)
}

func SaveUserCanvasAgentArchives(w http.ResponseWriter, r *http.Request, projectID string) {
	var request struct {
		SessionID string `json:"sessionId"`
		Archives  []struct {
			ID              string          `json:"id"`
			ArchivedAt      string          `json:"archivedAt"`
			UserText        string          `json:"userText"`
			Summary         string          `json:"summary"`
			SearchText      string          `json:"searchText"`
			NodeIDs         []string        `json:"nodeIds"`
			ToolNames       []string        `json:"toolNames"`
			EstimatedTokens int             `json:"estimatedTokens"`
			Messages        json.RawMessage `json:"messages"`
		} `json:"archives"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&request) != nil || len(request.Archives) == 0 || len(request.Archives) > 100 {
		Fail(w, "画布Agent归档数据无效")
		return
	}
	archives := make([]model.CanvasAgentArchive, 0, len(request.Archives))
	for _, archive := range request.Archives {
		if !json.Valid(archive.Messages) || len(archive.Messages) == 0 {
			Fail(w, "画布Agent归档证据格式无效")
			return
		}
		archives = append(archives, model.CanvasAgentArchive{
			ArchiveID: archive.ID, ArchivedAt: archive.ArchivedAt, UserText: archive.UserText,
			Summary: archive.Summary, SearchText: archive.SearchText, NodeIDs: archive.NodeIDs,
			ToolNames: archive.ToolNames, EstimatedTokens: archive.EstimatedTokens, Messages: string(archive.Messages),
		})
	}
	indexes, err := service.StoreCurrentUserCanvasAgentArchives(r.Context(), projectID, request.SessionID, archives)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, indexes)
}

func SearchUserCanvasAgentArchives(w http.ResponseWriter, r *http.Request, projectID string) {
	var request struct {
		SessionID string `json:"sessionId"`
		Query     string `json:"query"`
		MaxRounds int    `json:"maxRounds"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&request) != nil || request.SessionID == "" || request.Query == "" {
		Fail(w, "历史归档检索参数无效")
		return
	}
	archives, err := service.SearchCurrentUserCanvasAgentArchives(r.Context(), projectID, request.SessionID, request.Query, request.MaxRounds)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, archives)
}

func SaveUserCanvasAgentTurnLog(w http.ResponseWriter, r *http.Request, projectID string) {
	var request struct {
		SessionID     string `json:"sessionId"`
		TurnID        string `json:"turnId"`
		UserText      string `json:"userText"`
		AssistantText string `json:"assistantText"`
		Status        string `json:"status"`
		Model         string `json:"model"`
		StartedAt     string `json:"startedAt"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&request) != nil {
		Fail(w, "画布Agent轮次记录参数无效")
		return
	}
	err := service.SaveCurrentUserCanvasAgentTurnLog(r.Context(), projectID, service.CanvasAgentTurnLogInput{
		SessionID: request.SessionID, TurnID: request.TurnID, UserText: request.UserText,
		AssistantText: request.AssistantText, Status: request.Status, Model: request.Model, StartedAt: request.StartedAt,
	})
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"saved": true})
}

func SaveUserCanvasAgentModelCallLog(w http.ResponseWriter, r *http.Request, projectID, turnID string) {
	var request struct {
		SessionID            string `json:"sessionId"`
		CallNo               int    `json:"callNo"`
		Phase                string `json:"phase"`
		Purpose              string `json:"purpose"`
		Model                string `json:"model"`
		ChannelID            string `json:"channelId"`
		Status               string `json:"status"`
		EstimatedInputTokens int    `json:"estimatedInputTokens"`
		ActualInputTokens    int    `json:"actualInputTokens"`
		OutputTokens         int    `json:"outputTokens"`
		RequestSnapshot      string `json:"requestSnapshot"`
		ResponseText         string `json:"responseText"`
		ToolCalls            string `json:"toolCalls"`
		ToolResults          string `json:"toolResults"`
		ErrorText            string `json:"errorText"`
		StartedAt            string `json:"startedAt"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 5<<20)).Decode(&request) != nil {
		Fail(w, "画布Agent模型调用记录参数无效")
		return
	}
	err := service.SaveCurrentUserCanvasAgentModelCallLog(r.Context(), projectID, service.CanvasAgentModelCallLogInput{
		SessionID: request.SessionID, TurnID: turnID, CallNo: request.CallNo, Phase: request.Phase,
		Purpose: request.Purpose, Model: request.Model, ChannelID: request.ChannelID, Status: request.Status,
		EstimatedInputTokens: request.EstimatedInputTokens, ActualInputTokens: request.ActualInputTokens,
		OutputTokens: request.OutputTokens, RequestSnapshot: request.RequestSnapshot, ResponseText: request.ResponseText, ToolCalls: request.ToolCalls,
		ToolResults: request.ToolResults, ErrorText: request.ErrorText, StartedAt: request.StartedAt,
	})
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"saved": true})
}

func UserCanvasProject(w http.ResponseWriter, r *http.Request, projectID string) {
	project, err := service.CurrentUserCanvasProject(r.Context(), projectID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		FailWithStatus(w, http.StatusNotFound, "画布不存在或已删除")
		return
	}
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, project)
}

// 保存请求携带会话、编辑页代次和操作 ID；repository 据此校验写入者并识别重试，避免旧页面覆盖较新的画布。
func SaveUserCanvasProject(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Data                  json.RawMessage `json:"data"`
		SaveIntent            string
		EditorID              string
		Generation            uint64
		OperationID           string
		ArchiveStorageVersion int `json:"agentArchiveStorageVersion"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
		len(request.Data) == 0 {
		Fail(w, "数据内容不能为空")
		return
	}

	if (request.SaveIntent != "manual" && request.SaveIntent != "auto") || request.EditorID == "" || len(request.EditorID) > 80 || request.OperationID == "" || len(request.OperationID) > 80 {
		Fail(w, "画布保存客户端已更新，请保留本机草稿后刷新页面")
		return
	}
	sessionID, err := canvasSessionID(r)
	if err != nil {
		failCanvasWrite(w, err)
		return
	}
	project, err := service.SaveCurrentUserCanvasProject(
		r.Context(),
		request.Data,
		repository.CanvasWriteGuard{SessionID: sessionID, EditorID: request.EditorID, Generation: request.Generation, OperationID: request.OperationID, Automatic: request.SaveIntent == "auto", ArchiveStorageVersion: request.ArchiveStorageVersion},
	)
	if err != nil {
		failCanvasWrite(w, err)
		return
	}
	OK(w, project)
}

// 旧版整批同步会绕过单画布保存校验，明确拒绝并提示客户端保留本地草稿后切换到自动保存。
func SyncUserCanvasProjects(w http.ResponseWriter, r *http.Request) {
	Fail(w, "此旧版同步接口已停用，请保留本机草稿后刷新使用自动保存")
}
