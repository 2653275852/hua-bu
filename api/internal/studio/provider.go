package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

type ModelClient interface {
	Turn(context.Context, []map[string]any, []map[string]any) (map[string]any, error)
}
type HTTPModel struct{ BaseURL, Key, Name string }

func (m HTTPModel) Turn(ctx context.Context, messages, tools []map[string]any) (map[string]any, error) {
	if m.BaseURL == "" || m.Key == "" || m.Name == "" {
		return nil, errors.New("文本模型尚未配置：请设置新后端 STUDIO_MODEL_BASE_URL / KEY / NAME")
	}
	body, _ := json.Marshal(map[string]any{"model": m.Name, "messages": messages, "tools": tools, "tool_choice": "auto", "parallel_tool_calls": false, "stream": false})
	raw, e := providerHTTP(ctx, "POST", strings.TrimRight(m.BaseURL, "/")+"/chat/completions", m.Key, body)
	if e != nil {
		return nil, e
	}
	var response struct {
		Choices []struct {
			Message map[string]any `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(raw, &response) != nil || len(response.Choices) == 0 {
		return nil, errors.New("模型未返回有效消息")
	}
	return response.Choices[0].Message, nil
}
func providerHTTP(ctx context.Context, method, url, key string, body []byte) ([]byte, error) {
	request, e := http.NewRequestWithContext(ctx, method, url, bytes.NewReader(body))
	if e != nil {
		return nil, errors.New("服务地址配置无效")
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+key)
	response, e := (&http.Client{Timeout: 100 * time.Second}).Do(request)
	if e != nil {
		return nil, errors.New("上游请求未获得确认")
	}
	defer response.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if e != nil {
		return nil, errors.New("上游响应读取失败")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, errors.New("上游服务返回非成功状态，请检查后端渠道配置与上游任务状态")
	}
	return raw, nil
}

type MediaResult struct {
	Submitted  *bool  `json:"submitted"`
	Status     string `json:"status"`
	UpstreamID string `json:"upstreamId"`
	URL        string `json:"url"`
	Error      string `json:"error"`
}
type MediaClient interface {
	Submit(context.Context, MediaJob) (MediaResult, error)
	Lookup(context.Context, MediaJob) (MediaResult, error)
}

// Gateway contract: POST /tasks accepts clientTaskId; GET /tasks/{clientTaskId}
// MUST query that same task. A not-found/timeout is unknown, never retry-submit.
type HTTPMedia struct{ BaseURL, Key string }

func (m HTTPMedia) Submit(ctx context.Context, j MediaJob) (MediaResult, error) {
	if m.BaseURL == "" {
		no := false
		return MediaResult{Status: "failed", Error: "媒体服务尚未配置", Submitted: &no}, nil
	}
	contextData := json.RawMessage(j.Context)
	if !json.Valid(contextData) {
		contextData = []byte("{}")
	}
	body, _ := json.Marshal(map[string]any{"clientTaskId": j.ID, "kind": j.Kind, "prompt": j.Prompt, "projectId": j.ProjectID, "context": contextData})
	return m.request(ctx, "POST", "/tasks", body)
}
func (m HTTPMedia) Lookup(ctx context.Context, j MediaJob) (MediaResult, error) {
	return m.request(ctx, "GET", "/tasks/"+j.ID, nil)
}
func (m HTTPMedia) request(ctx context.Context, method, path string, body []byte) (MediaResult, error) {
	var result MediaResult
	if m.BaseURL == "" {
		return result, errors.New("媒体任务状态未知，服务尚未配置")
	}
	raw, e := providerHTTP(ctx, method, strings.TrimRight(m.BaseURL, "/")+path, m.Key, body)
	if e != nil {
		return result, e
	}
	if json.Unmarshal(raw, &result) != nil {
		return result, errors.New("媒体响应无效，提交状态未知")
	}
	if result.Status != "running" && result.Status != "succeeded" && result.Status != "failed" {
		return result, errors.New("媒体服务未返回可识别状态")
	}
	if result.Status == "succeeded" && result.URL == "" {
		return result, errors.New("媒体成功响应缺少结果地址")
	}
	if result.Submitted == nil {
		yes := true
		result.Submitted = &yes
	}
	return result, nil
}
