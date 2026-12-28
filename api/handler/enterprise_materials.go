package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

const (
	enterpriseMaterialBatchLimit = 20
	enterpriseMaterialFileLimit  = 200 << 20
	enterpriseMaterialBodyLimit  = 1 << 30
)

type enterpriseMaterialAnalysisRequest struct {
	ID        string
	Model     string
	ChannelID string
}

var enterpriseMaterialAnalysisQueue = make(chan enterpriseMaterialAnalysisRequest, 200)
var startEnterpriseMaterialAnalysisOnce sync.Once

func StartEnterpriseMaterialAnalysisWorker() {
	startEnterpriseMaterialAnalysisOnce.Do(func() {
		for worker := 0; worker < 2; worker++ {
			go func() {
				for request := range enterpriseMaterialAnalysisQueue {
					runEnterpriseMaterialAnalysis(request)
				}
			}()
		}
		items, err := service.ListRecoverableEnterpriseMaterialAnalyses()
		if err != nil {
			log.Printf("enterprise material analysis recovery failed: %v", err)
			return
		}
		for _, item := range items {
			select {
			case enterpriseMaterialAnalysisQueue <- enterpriseMaterialAnalysisRequest{ID: item.ID, Model: item.AnalysisModel, ChannelID: item.AnalysisChannelID}:
			default:
				log.Printf("enterprise material analysis recovery queue full")
			}
		}
	})
}

func AdminEnterpriseMaterials(w http.ResponseWriter, r *http.Request) {
	result, err := service.ListEnterpriseMaterials(parseQuery(r))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminGetEnterpriseMaterial(w http.ResponseWriter, r *http.Request, id string) {
	item, err := service.GetEnterpriseMaterial(id)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, item)
}

func AdminUploadEnterpriseMaterials(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, enterpriseMaterialBodyLimit)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		Fail(w, "上传请求过大或格式错误")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		Fail(w, "请选择图片或视频文件")
		return
	}
	if len(files) > enterpriseMaterialBatchLimit {
		Fail(w, "单次最多上传20个文件")
		return
	}
	items := make([]model.EnterpriseMaterial, 0, len(files))
	failed := make([]map[string]string, 0)
	for _, header := range files {
		item, err := uploadEnterpriseMaterial(r, header)
		if err != nil {
			failed = append(failed, map[string]string{"filename": header.Filename, "reason": err.Error()})
			continue
		}
		items = append(items, item)
	}
	OK(w, map[string]any{"items": items, "failed": failed, "uploaded": len(items), "failedCount": len(failed)})
}

func uploadEnterpriseMaterial(r *http.Request, header *multipart.FileHeader) (model.EnterpriseMaterial, error) {
	if header.Size <= 0 || header.Size > enterpriseMaterialFileLimit {
		return model.EnterpriseMaterial{}, errors.New("文件为空或超过200MB")
	}
	file, err := header.Open()
	if err != nil {
		return model.EnterpriseMaterial{}, errors.New("无法读取上传文件")
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, enterpriseMaterialFileLimit+1))
	if err != nil {
		return model.EnterpriseMaterial{}, errors.New("读取上传文件失败")
	}
	if len(data) == 0 || len(data) > enterpriseMaterialFileLimit {
		return model.EnterpriseMaterial{}, errors.New("文件为空或超过200MB")
	}
	contentType := strings.TrimSpace(header.Header.Get("Content-Type"))
	if contentType == "" || contentType == "application/octet-stream" {
		contentType = http.DetectContentType(data)
	}
	contentType, _, _ = mime.ParseMediaType(contentType)
	if !strings.HasPrefix(contentType, "image/") && !strings.HasPrefix(contentType, "video/") {
		return model.EnterpriseMaterial{}, errors.New("仅支持图片和视频")
	}
	if strings.HasPrefix(contentType, "image/") && len(data) > 40<<20 {
		return model.EnterpriseMaterial{}, errors.New("图片不能超过40MB")
	}
	upload, err := service.UploadStorageObject(r.Context(), filepath.Base(header.Filename), contentType, data)
	if err != nil {
		return model.EnterpriseMaterial{}, err
	}
	return service.NewEnterpriseMaterial(upload, strings.TrimSuffix(filepath.Base(header.Filename), filepath.Ext(header.Filename)))
}

func AdminReviewEnterpriseMaterial(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		Description string   `json:"description"`
		Tags        []string `json:"tags"`
		Category    string   `json:"category"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		Fail(w, "素材审核内容格式错误")
		return
	}
	item, err := service.GetEnterpriseMaterial(id)
	if err != nil {
		FailError(w, err)
		return
	}
	item.Description, item.Tags, item.Category = input.Description, input.Tags, input.Category
	item.SuggestedDescription, item.SuggestedTags, item.SuggestedCategory = "", nil, ""
	item.AnalysisStatus, item.AnalysisError = "reviewed", ""
	result, err := service.SaveEnterpriseMaterial(item)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, result)
}

func AdminAnalyzeEnterpriseMaterial(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		Model     string `json:"model"`
		ChannelID string `json:"channelId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || strings.TrimSpace(input.Model) == "" {
		Fail(w, "请选择素材理解模型")
		return
	}
	item, err := service.GetEnterpriseMaterial(id)
	if err != nil {
		FailError(w, err)
		return
	}
	if _, err := service.SelectModelChannelForModel(input.Model, input.ChannelID, false); err != nil {
		Fail(w, "所选素材理解模型当前不可用")
		return
	}
	item.AnalysisStatus, item.AnalysisError = "processing", ""
	item.AnalysisModel, item.AnalysisChannelID = input.Model, input.ChannelID
	if _, err := service.SaveEnterpriseMaterial(item); err != nil {
		FailError(w, err)
		return
	}
	StartEnterpriseMaterialAnalysisWorker()
	select {
	case enterpriseMaterialAnalysisQueue <- enterpriseMaterialAnalysisRequest{ID: item.ID, Model: input.Model, ChannelID: input.ChannelID}:
		OK(w, item)
	default:
		item.AnalysisStatus, item.AnalysisError = "failed", "素材理解队列已满，请稍后重试"
		_, _ = service.SaveEnterpriseMaterial(item)
		Fail(w, item.AnalysisError)
	}
}

func runEnterpriseMaterialAnalysis(request enterpriseMaterialAnalysisRequest) {
	item, err := service.GetEnterpriseMaterial(request.ID)
	if err != nil {
		return
	}
	result, err := analyzeEnterpriseMaterial(context.Background(), item, request.Model, request.ChannelID)
	if err != nil {
		item.AnalysisStatus, item.AnalysisError = "failed", err.Error()
	} else {
		item.SuggestedDescription, item.SuggestedTags, item.SuggestedCategory = result.Description, result.Tags, result.Category
		item.AnalysisStatus, item.AnalysisError = "completed", ""
	}
	if _, saveErr := service.SaveEnterpriseMaterial(item); saveErr != nil {
		log.Printf("enterprise material analysis result save failed: %v", saveErr)
	}
}

type enterpriseMaterialSuggestion struct {
	Description string   `json:"description"`
	Tags        []string `json:"tags"`
	Category    string   `json:"category"`
}

func analyzeEnterpriseMaterial(ctx context.Context, item model.EnterpriseMaterial, modelName, channelID string) (enterpriseMaterialSuggestion, error) {
	channel, err := service.SelectModelChannelForModel(modelName, channelID, false)
	if err != nil {
		return enterpriseMaterialSuggestion{}, fmt.Errorf("素材理解模型不可用：%w", err)
	}
	var tags, categories []string
	filterList, err := service.ListEnterpriseMaterials(model.Query{Page: 1, PageSize: 500})
	if err == nil {
		tags, categories = filterList.Tags, filterList.Categories
	}
	prompt := `你负责整理企业短剧素材。请根据素材本身客观描述可见内容，并建议适合后续检索的简洁中文标签。不要推测人物身份、地点、品牌或画面外信息。只返回JSON对象，格式为 {"description":"...","tags":["..."],"category":"..."}。优先复用现有标签和分类。现有标签：` + strings.Join(tags, "、") + "。现有分类：" + strings.Join(categories, "、")
	mediaPart := map[string]any{}
	if item.Type == model.AssetTypeImage {
		mediaPart = map[string]any{"type": "image_url", "image_url": map[string]any{"url": item.URL}}
	} else if item.Type == model.AssetTypeVideo {
		mediaPart = map[string]any{"type": "video_url", "video_url": map[string]any{"url": item.URL}}
	} else {
		return enterpriseMaterialSuggestion{}, errors.New("只支持分析图片和视频")
	}
	body, err := json.Marshal(map[string]any{"model": modelName, "stream": false, "messages": []any{map[string]any{"role": "user", "content": []any{map[string]any{"type": "text", "text": prompt}, mediaPart}}}})
	if err != nil {
		return enterpriseMaterialSuggestion{}, err
	}
	prepared, _, err := prepareAIProtocolRequest(aiProtocolRequest{mode: aiProtocolProxyRequest, body: body, contentType: "application/json", modelName: modelName, channel: channel, endpoint: "/chat/completions", path: resolveAIProxyPath(channel, modelName, "/chat/completions")})
	if err != nil {
		return enterpriseMaterialSuggestion{}, fmt.Errorf("整理模型请求失败：%w", err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, service.BuildModelChannelURL(channel, prepared.path), bytes.NewReader(prepared.body))
	if err != nil {
		return enterpriseMaterialSuggestion{}, errors.New("创建模型请求失败")
	}
	service.SetModelChannelAuthHeader(request, channel)
	request.Header.Set("Content-Type", "application/json")
	response, err := service.HTTPClientForChannel(channel).Do(request)
	if err != nil {
		return enterpriseMaterialSuggestion{}, fmt.Errorf("调用素材理解模型失败：%w", err)
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, 2<<20))
	if err != nil {
		return enterpriseMaterialSuggestion{}, errors.New("读取模型结果失败")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return enterpriseMaterialSuggestion{}, fmt.Errorf("素材理解模型返回 HTTP %s", strconv.Itoa(response.StatusCode))
	}
	content := extractEnterpriseMaterialModelText(responseBody, channel)
	var result enterpriseMaterialSuggestion
	if err := json.Unmarshal([]byte(strings.TrimSpace(content)), &result); err != nil {
		return result, fmt.Errorf("素材理解模型未返回有效JSON：%w", err)
	}
	result.Description = strings.TrimSpace(result.Description)
	if result.Description == "" {
		return result, errors.New("素材理解模型未生成描述")
	}
	result.Tags = uniqueEnterpriseMaterialTags(result.Tags)
	result.Category = strings.TrimSpace(result.Category)
	log.Printf("enterprise material analyzed type=%s model=%s", item.Type, modelName)
	return result, nil
}

func extractEnterpriseMaterialModelText(body []byte, channel model.ModelChannel) string {
	var payload map[string]any
	if json.Unmarshal(body, &payload) != nil {
		return ""
	}
	if service.IsGeminiChannel(channel) {
		candidates, _ := payload["candidates"].([]any)
		if len(candidates) > 0 {
			candidate, _ := candidates[0].(map[string]any)
			content, _ := candidate["content"].(map[string]any)
			parts, _ := content["parts"].([]any)
			for _, part := range parts {
				if row, ok := part.(map[string]any); ok {
					if text, ok := row["text"].(string); ok {
						return text
					}
				}
			}
		}
	}
	choices, _ := payload["choices"].([]any)
	if len(choices) == 0 {
		return ""
	}
	choice, _ := choices[0].(map[string]any)
	message, _ := choice["message"].(map[string]any)
	if text, ok := message["content"].(string); ok {
		return text
	}
	if parts, ok := message["content"].([]any); ok {
		for _, part := range parts {
			if row, ok := part.(map[string]any); ok {
				if text, ok := row["text"].(string); ok {
					return text
				}
			}
		}
	}
	return ""
}

func uniqueEnterpriseMaterialTags(values []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && len([]rune(value)) <= 40 && !seen[value] {
			seen[value] = true
			out = append(out, value)
		}
	}
	if len(out) > 20 {
		out = out[:20]
	}
	return out
}

func AdminDeleteEnterpriseMaterial(w http.ResponseWriter, r *http.Request, id string) {
	item, err := service.GetEnterpriseMaterial(id)
	if err != nil {
		FailError(w, err)
		return
	}
	if strings.HasPrefix(item.StorageKey, "server:") {
		if err := service.DeleteStorageObject(r.Context(), strings.TrimPrefix(item.StorageKey, "server:"), nil); err != nil {
			FailError(w, err)
			return
		}
	}
	if err := service.DeleteEnterpriseMaterial(id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
