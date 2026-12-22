package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const canvasAgentArchiveStorage = "mysql"

type CanvasAgentTurnLogInput struct {
	SessionID     string
	TurnID        string
	UserText      string
	AssistantText string
	Status        string
	Model         string
	StartedAt     string
}

type CanvasAgentModelCallLogInput struct {
	SessionID            string
	TurnID               string
	CallNo               int
	Phase                string
	Purpose              string
	Model                string
	ChannelID            string
	Status               string
	EstimatedInputTokens int
	ActualInputTokens    int
	OutputTokens         int
	RequestSnapshot      string
	ResponseText         string
	ToolCalls            string
	ToolResults          string
	ErrorText            string
	StartedAt            string
}

func SaveCurrentUserCanvasAgentTurnLog(ctx context.Context, projectID string, input CanvasAgentTurnLogInput) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return errors.New("请先登录")
	}
	if !validCanvasAgentTurnScope(projectID, input.SessionID, input.TurnID) || len(input.UserText) > 1<<20 || len(input.AssistantText) > 1<<20 || len(input.Model) > 191 {
		return errors.New("画布Agent问答记录参数无效")
	}
	if input.Status != "running" && input.Status != "completed" && input.Status != "failed" && input.Status != "stopped" {
		return errors.New("画布Agent问答状态无效")
	}
	if _, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil {
		return errors.New("画布不存在或已删除")
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	startedAt := input.StartedAt
	if startedAt == "" || len(startedAt) > 40 {
		startedAt = now
	}
	return repository.UpsertUserCanvasAgentTurnLog(model.CanvasAgentTurnLog{
		UserID: user.ID, ProjectID: projectID, SessionID: input.SessionID, TurnID: input.TurnID,
		UserText: input.UserText, AssistantText: input.AssistantText, Status: input.Status, Model: input.Model, StartedAt: startedAt, UpdatedAt: now,
	})
}

func SaveCurrentUserCanvasAgentModelCallLog(ctx context.Context, projectID string, input CanvasAgentModelCallLogInput) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return errors.New("请先登录")
	}
	if !validCanvasAgentTurnScope(projectID, input.SessionID, input.TurnID) || input.CallNo < 1 || input.CallNo > 1000 || len(input.Model) > 191 || len(input.ChannelID) > 191 || len(input.Phase) > 32 || len(input.Purpose) > 48 || len(input.RequestSnapshot) > 4<<20 || len(input.ResponseText) > 256<<10 || len(input.ErrorText) > 2_000 || len(input.ToolCalls) > 64_000 || len(input.ToolResults) > 64_000 {
		return errors.New("画布Agent模型调用记录参数无效")
	}
	if input.Status != "running" && input.Status != "completed" && input.Status != "failed" {
		return errors.New("画布Agent模型调用状态无效")
	}
	if !json.Valid([]byte(input.RequestSnapshot)) || !json.Valid([]byte(input.ToolCalls)) || !json.Valid([]byte(input.ToolResults)) {
		return errors.New("画布Agent工具调用记录格式无效")
	}
	if _, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil {
		return errors.New("画布不存在或已删除")
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	startedAt := input.StartedAt
	if startedAt == "" || len(startedAt) > 40 {
		startedAt = now
	}
	return repository.UpsertUserCanvasAgentModelCall(model.CanvasAgentModelCallLog{
		UserID: user.ID, ProjectID: projectID, SessionID: input.SessionID, TurnID: input.TurnID, CallNo: input.CallNo,
		Phase: input.Phase, Purpose: input.Purpose, Model: input.Model, ChannelID: input.ChannelID, Status: input.Status,
		EstimatedInputTokens: input.EstimatedInputTokens, ActualInputTokens: input.ActualInputTokens, OutputTokens: input.OutputTokens,
		RequestSnapshot: input.RequestSnapshot, ResponseText: input.ResponseText, ToolCalls: input.ToolCalls, ToolResults: input.ToolResults, ErrorText: input.ErrorText,
		StartedAt: startedAt, UpdatedAt: now,
	})
}

func validCanvasAgentTurnScope(projectID, sessionID, turnID string) bool {
	return strings.TrimSpace(projectID) != "" && len(projectID) <= 191 && strings.TrimSpace(sessionID) != "" && len(sessionID) <= 191 && strings.TrimSpace(turnID) != "" && len(turnID) <= 191
}

type canvasAgentArchiveIndex struct {
	ID              string          `json:"id"`
	ArchivedAt      string          `json:"archivedAt"`
	Messages        json.RawMessage `json:"messages"`
	UserText        string          `json:"userText"`
	Summary         string          `json:"summary"`
	SearchText      string          `json:"searchText"`
	NodeIDs         []string        `json:"nodeIds"`
	ToolNames       []string        `json:"toolNames"`
	EstimatedTokens int             `json:"estimatedTokens"`
	Storage         string          `json:"storage"`
}

// ExternalizeCanvasProjectArchives migrates legacy evidence during save, then leaves only DB pointers in canvas JSON.
func ExternalizeCanvasProjectArchives(ctxUserID string, raw json.RawMessage) (json.RawMessage, error) {
	var project map[string]json.RawMessage
	if err := json.Unmarshal(raw, &project); err != nil {
		return nil, err
	}
	var projectID string
	_ = json.Unmarshal(project["id"], &projectID)
	var sessions []map[string]json.RawMessage
	if len(project["chatSessions"]) == 0 || json.Unmarshal(project["chatSessions"], &sessions) != nil {
		return raw, nil
	}
	changed := false
	for _, session := range sessions {
		var sessionID string
		_ = json.Unmarshal(session["id"], &sessionID)
		if sessionID == "" || len(session["protocolArchive"]) == 0 {
			continue
		}
		var entries []json.RawMessage
		if json.Unmarshal(session["protocolArchive"], &entries) != nil || len(entries) == 0 {
			continue
		}
		stored := make([]model.CanvasAgentArchive, 0, len(entries))
		indexes := make([]canvasAgentArchiveIndex, 0, len(entries))
		for _, entry := range entries {
			var archive struct {
				ID              string          `json:"id"`
				ArchivedAt      string          `json:"archivedAt"`
				Storage         string          `json:"storage"`
				Messages        json.RawMessage `json:"messages"`
				UserText        string          `json:"userText"`
				Summary         string          `json:"summary"`
				SearchText      string          `json:"searchText"`
				NodeIDs         []string        `json:"nodeIds"`
				ToolNames       []string        `json:"toolNames"`
				EstimatedTokens int             `json:"estimatedTokens"`
			}
			if json.Unmarshal(entry, &archive) != nil || archive.ID == "" {
				continue
			}
			indexes = append(indexes, canvasAgentArchiveIndex{ID: archive.ID, ArchivedAt: archive.ArchivedAt, Messages: json.RawMessage("[]"), NodeIDs: []string{}, ToolNames: []string{}, Storage: canvasAgentArchiveStorage})
			if archive.Storage == canvasAgentArchiveStorage || len(archive.Messages) == 0 || string(archive.Messages) == "null" {
				continue
			}
			searchText := archive.SearchText
			if searchText == "" {
				searchText = strings.Join([]string{archive.UserText, archive.Summary, string(archive.Messages)}, "\n")
			}
			stored = append(stored, model.CanvasAgentArchive{
				ArchiveID: archive.ID, ArchivedAt: archive.ArchivedAt, UserText: archive.UserText,
				Summary: archive.Summary, SearchText: searchText, NodeIDs: archive.NodeIDs,
				ToolNames: archive.ToolNames, EstimatedTokens: archive.EstimatedTokens, Messages: string(archive.Messages),
			})
		}
		if len(stored) > 0 {
			if err := repository.SaveUserCanvasAgentArchives(ctxUserID, projectID, sessionID, stored); err != nil {
				return nil, err
			}
		}
		sort.SliceStable(indexes, func(i, j int) bool { return indexes[i].ArchivedAt < indexes[j].ArchivedAt })
		if len(indexes) > 20 {
			indexes = indexes[len(indexes)-20:]
		}
		encoded, err := json.Marshal(indexes)
		if err != nil {
			return nil, err
		}
		session["protocolArchive"] = encoded
		changed = true
	}
	if !changed {
		return raw, nil
	}
	encodedSessions, err := json.Marshal(sessions)
	if err != nil {
		return nil, err
	}
	project["chatSessions"] = encodedSessions
	return json.Marshal(project)
}

func StoreCurrentUserCanvasAgentArchives(ctx context.Context, projectID, sessionID string, archives []model.CanvasAgentArchive) ([]json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	if len(projectID) == 0 || len(projectID) > 191 || len(sessionID) == 0 || len(sessionID) > 191 || len(archives) > 100 {
		return nil, errors.New("画布Agent归档参数无效")
	}
	if _, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil {
		return nil, errors.New("画布不存在或已删除")
	}
	if err := repository.SaveUserCanvasAgentArchives(user.ID, projectID, sessionID, archives); err != nil {
		return nil, err
	}
	indexes := make([]json.RawMessage, 0, len(archives))
	for _, archive := range archives {
		index, _ := json.Marshal(canvasAgentArchiveIndex{ID: archive.ArchiveID, ArchivedAt: archive.ArchivedAt, Messages: json.RawMessage("[]"), NodeIDs: []string{}, ToolNames: []string{}, Storage: canvasAgentArchiveStorage})
		indexes = append(indexes, index)
	}
	return indexes, nil
}

func SearchCurrentUserCanvasAgentArchives(ctx context.Context, projectID, sessionID, query string, maxRounds int) ([]json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	if len(projectID) == 0 || len(projectID) > 191 || len(sessionID) == 0 || len(sessionID) > 191 || len(query) > 20_000 {
		return nil, errors.New("历史归档检索参数无效")
	}
	if maxRounds < 1 || maxRounds > 4 {
		maxRounds = 4
	}
	if _, err := repository.GetUserCanvasProject(user.ID, projectID); err != nil {
		return nil, errors.New("画布不存在或已删除")
	}
	terms := canvasArchiveQueryTerms(query)
	if len(terms) == 0 {
		return []json.RawMessage{}, nil
	}
	archives, err := repository.SearchUserCanvasAgentArchiveCandidates(user.ID, projectID, sessionID, terms, 2_000)
	if err != nil {
		return nil, err
	}
	queryIDs := canvasArchiveIDPattern.FindAllString(query, -1)
	type candidate struct {
		entry model.CanvasAgentArchive
		score int
	}
	candidates := make([]candidate, 0)
	for _, entry := range archives {
		text := canvasArchiveNormalize(entry.UserText + "\n" + entry.Summary + "\n" + entry.SearchText + "\n" + entry.Messages)
		score := 0
		for _, id := range queryIDs {
			for _, nodeID := range entry.NodeIDs {
				if id == nodeID {
					score += 100
					break
				}
			}
		}
		for _, term := range terms {
			if strings.Contains(text, term) {
				score += 10
			}
		}
		if normalizedQuery := canvasArchiveNormalize(query); len([]rune(normalizedQuery)) >= 4 && strings.Contains(canvasArchiveNormalize(entry.UserText), normalizedQuery) {
			score += 40
		}
		if score > 0 {
			candidates = append(candidates, candidate{entry: entry, score: score})
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].score != candidates[j].score {
			return candidates[i].score > candidates[j].score
		}
		return candidates[i].entry.ArchivedAt > candidates[j].entry.ArchivedAt
	})
	result := make([]json.RawMessage, 0, maxRounds)
	archiveIDs := make([]string, 0, maxRounds)
	for _, candidate := range candidates {
		if len(result) >= maxRounds {
			break
		}
		archiveIDs = append(archiveIDs, candidate.entry.ArchiveID)
		result = append(result, json.RawMessage{})
	}
	if len(archiveIDs) == 0 {
		return result, nil
	}
	evidence, err := repository.LoadUserCanvasAgentArchiveEvidence(user.ID, projectID, sessionID, archiveIDs)
	if err != nil {
		return nil, err
	}
	evidenceByID := make(map[string]model.CanvasAgentArchive, len(evidence))
	for _, entry := range evidence {
		evidenceByID[entry.ArchiveID] = entry
	}
	for index, archiveID := range archiveIDs {
		entry := evidenceByID[archiveID]
		var messages json.RawMessage = json.RawMessage("[]")
		if json.Valid([]byte(entry.Messages)) {
			messages = json.RawMessage(entry.Messages)
		}
		value, _ := json.Marshal(map[string]any{
			"id": entry.ArchiveID, "archivedAt": entry.ArchivedAt,
			"messages": messages, "userText": entry.UserText, "summary": entry.Summary,
			"searchText": entry.SearchText, "nodeIds": entry.NodeIDs,
			"toolNames": entry.ToolNames, "estimatedTokens": entry.EstimatedTokens,
		})
		result[index] = value
	}
	return result, nil
}

var canvasArchiveIDPattern = regexp.MustCompile(`(?:text|video|image|audio|group)-[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{20,}`)

func canvasArchiveQueryTerms(value string) []string {
	terms := map[string]struct{}{}
	runes := []rune(strings.ToLower(value))
	for index := 0; index < len(runes); {
		if unicode.Is(unicode.Han, runes[index]) {
			end := index + 1
			for end < len(runes) && unicode.Is(unicode.Han, runes[end]) {
				end++
			}
			for pos := index; pos < end; pos++ {
				if pos+1 < end {
					terms[string(runes[pos:pos+2])] = struct{}{}
				}
			}
			phrase := string(runes[index:end])
			if len([]rune(phrase)) >= 2 {
				terms[phrase] = struct{}{}
			}
			index = end
			continue
		}
		if unicode.IsLetter(runes[index]) || unicode.IsDigit(runes[index]) || runes[index] == '_' || runes[index] == '-' {
			end := index + 1
			for end < len(runes) && (unicode.IsLetter(runes[end]) || unicode.IsDigit(runes[end]) || runes[end] == '_' || runes[end] == '-') {
				end++
			}
			term := string(runes[index:end])
			if len(term) >= 3 {
				terms[term] = struct{}{}
			}
			index = end
			continue
		}
		index++
	}
	result := make([]string, 0, len(terms))
	for term := range terms {
		if canvasArchiveStopWords[term] {
			continue
		}
		result = append(result, term)
	}
	sort.Slice(result, func(i, j int) bool { return len([]rune(result[i])) > len([]rune(result[j])) })
	if len(result) > 32 {
		result = result[:32]
	}
	return result
}

var canvasArchiveStopWords = map[string]bool{
	"这个": true, "那个": true, "怎么": true, "如何": true, "现在": true,
	"继续": true, "处理": true, "上次": true, "历史": true, "内容": true,
	"看看": true, "帮我": true, "可以": true,
}

func canvasArchiveNormalize(value string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.IsPunct(r) || unicode.IsSymbol(r) {
			return -1
		}
		return unicode.ToLower(r)
	}, value)
}
