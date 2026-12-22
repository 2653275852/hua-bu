package model

// CanvasAgentArchive 按账号、画布和会话保存网页 Agent 的历史证据，不参与画布 JSON 自动保存。
type CanvasAgentArchive struct {
	UserID          string   `json:"userId" gorm:"primaryKey;size:191;index:idx_canvas_agent_archive_scope,priority:1"`
	ProjectID       string   `json:"projectId" gorm:"primaryKey;size:191;index:idx_canvas_agent_archive_scope,priority:2"`
	SessionID       string   `json:"sessionId" gorm:"primaryKey;size:191;index:idx_canvas_agent_archive_scope,priority:3"`
	ArchiveID       string   `json:"id" gorm:"primaryKey;size:191"`
	ArchivedAt      string   `json:"archivedAt" gorm:"size:40;index:idx_canvas_agent_archive_scope,priority:4"`
	UserText        string   `json:"userText" gorm:"type:text"`
	Summary         string   `json:"summary" gorm:"type:text"`
	SearchText      string   `json:"searchText" gorm:"type:longtext"`
	NodeIDs         []string `json:"nodeIds" gorm:"serializer:json;type:longtext"`
	ToolNames       []string `json:"toolNames" gorm:"serializer:json;type:text"`
	EstimatedTokens int      `json:"estimatedTokens"`
	Messages        string   `json:"messages" gorm:"type:longtext"`
}

// CanvasAgentTurnLog stores one user question and its final answer independently from the canvas JSON.
type CanvasAgentTurnLog struct {
	UserID        string `json:"userId" gorm:"primaryKey;size:191;index:idx_canvas_agent_turn_scope,priority:1"`
	ProjectID     string `json:"projectId" gorm:"primaryKey;size:191;index:idx_canvas_agent_turn_scope,priority:2"`
	SessionID     string `json:"sessionId" gorm:"primaryKey;size:191;index:idx_canvas_agent_turn_scope,priority:3"`
	TurnID        string `json:"turnId" gorm:"primaryKey;size:191"`
	UserText      string `json:"userText" gorm:"type:longtext"`
	AssistantText string `json:"assistantText" gorm:"type:longtext"`
	Status        string `json:"status" gorm:"size:24"`
	Model         string `json:"model" gorm:"size:191"`
	StartedAt     string `json:"startedAt" gorm:"size:40"`
	UpdatedAt     string `json:"updatedAt" gorm:"size:40;index:idx_canvas_agent_turn_scope,priority:4"`
}

// CanvasAgentModelCallLog records each logical model request within one user turn.
type CanvasAgentModelCallLog struct {
	UserID               string `json:"userId" gorm:"primaryKey;size:191;index:idx_canvas_agent_model_call_scope,priority:1"`
	ProjectID            string `json:"projectId" gorm:"primaryKey;size:191;index:idx_canvas_agent_model_call_scope,priority:2"`
	SessionID            string `json:"sessionId" gorm:"primaryKey;size:191;index:idx_canvas_agent_model_call_scope,priority:3"`
	TurnID               string `json:"turnId" gorm:"primaryKey;size:191;index:idx_canvas_agent_model_call_scope,priority:4"`
	CallNo               int    `json:"callNo" gorm:"primaryKey"`
	Phase                string `json:"phase" gorm:"size:32"`
	Purpose              string `json:"purpose" gorm:"size:48"`
	Model                string `json:"model" gorm:"size:191"`
	ChannelID            string `json:"channelId" gorm:"size:191"`
	Status               string `json:"status" gorm:"size:24"`
	EstimatedInputTokens int    `json:"estimatedInputTokens"`
	ActualInputTokens    int    `json:"actualInputTokens"`
	OutputTokens         int    `json:"outputTokens"`
	RequestSnapshot      string `json:"requestSnapshot" gorm:"type:longtext"`
	ResponseText         string `json:"responseText" gorm:"type:longtext"`
	ToolCalls            string `json:"toolCalls" gorm:"type:longtext"`
	ToolResults          string `json:"toolResults" gorm:"type:longtext"`
	ErrorText            string `json:"errorText" gorm:"type:text"`
	StartedAt            string `json:"startedAt" gorm:"size:40"`
	UpdatedAt            string `json:"updatedAt" gorm:"size:40"`
}
