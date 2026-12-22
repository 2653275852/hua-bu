package handler

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

// Grsai 使用 JSON 请求而通用图片接口可能是 multipart；这里把表单字段和参考图转换为 Grsai 的 images 数组。
func prepareGrsaiImageRequest(input aiProtocolRequest) (aiProtocolRequest, bool, error) {
	if input.mode != aiProtocolProxyRequest || !service.IsGrsaiChannel(input.channel) || input.endpoint != "/images/generations" && input.endpoint != "/images/edits" {
		return input, false, nil
	}
	input.failureLabel = "Grsai image"
	var request map[string]any
	if strings.HasPrefix(strings.ToLower(input.contentType), "multipart/form-data") {
		var err error
		request, err = readGrsaiMultipartRequest(input.body, input.contentType)
		if err != nil {
			return input, true, err
		}
	} else if err := json.Unmarshal(input.body, &request); err != nil {
		return input, true, errors.New("Grsai 图片请求参数格式错误")
	}
	modelName := grsaiString(request, "model")
	if modelName == "" {
		modelName = input.modelName
	}
	prompt := grsaiString(request, "prompt")
	if modelName == "" || prompt == "" {
		return input, true, errors.New("Grsai 图片请求缺少模型名称或提示词")
	}
	payload := map[string]any{
		"model": modelName, "prompt": prompt, "images": grsaiImages(request), "replyType": "json",
	}
	if aspectRatio := firstNonEmpty(grsaiString(request, "aspectRatio"), grsaiString(request, "aspect_ratio"), grsaiString(request, "size")); aspectRatio != "" {
		payload["aspectRatio"] = aspectRatio
	}
	if quality := grsaiString(request, "quality"); quality != "" {
		payload["quality"] = quality
	}
	if background := grsaiString(request, "background"); background != "" {
		payload["background"] = background
	}
	if mask := grsaiString(request, "mask"); mask != "" {
		payload["mask"] = mask
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return input, true, errors.New("Grsai 图片请求参数转换失败")
	}
	input.body = body
	input.contentType = "application/json"
	return input, true, nil
}

func readGrsaiMultipartRequest(body []byte, contentType string) (map[string]any, error) {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil || params["boundary"] == "" {
		return nil, errors.New("Grsai 图片请求缺少有效的 multipart boundary")
	}
	request := map[string]any{}
	reader := multipart.NewReader(bytes.NewReader(body), params["boundary"])
	for {
		part, err := reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, errors.New("Grsai 参考图读取失败")
		}
		value, err := io.ReadAll(io.LimitReader(part, 32<<20))
		_ = part.Close()
		if err != nil {
			return nil, errors.New("Grsai 参考图读取失败")
		}
		if part.FileName() != "" {
			if part.FormName() == "mask" {
				return nil, errors.New("Grsai 遮罩图需要提供可访问的图片 URL")
			}
			mimeType := strings.TrimSpace(strings.Split(part.Header.Get("Content-Type"), ";")[0])
			if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
				mimeType = mime.TypeByExtension(strings.ToLower(filepath.Ext(part.FileName())))
				if !strings.HasPrefix(strings.ToLower(mimeType), "image/") {
					mimeType = "image/png"
				}
			}
			images, _ := request["images"].([]any)
			request["images"] = append(images, "data:"+mimeType+";base64,"+base64.StdEncoding.EncodeToString(value))
			continue
		}
		key := part.FormName()
		if key == "" {
			continue
		}
		text := string(value)
		if key == "image" || key == "images" || key == "image_url" || key == "image_urls" {
			images, _ := request["images"].([]any)
			items := []string{text}
			if (key == "images" || key == "image_urls") && !strings.HasPrefix(strings.ToLower(strings.TrimSpace(text)), "data:") {
				items = strings.Split(text, ",")
			}
			for _, item := range items {
				if item = strings.TrimSpace(item); item != "" {
					request["images"] = append(images, item)
				}
			}
			continue
		}
		request[key] = text
	}
	return request, nil
}

func grsaiImages(request map[string]any) []string {
	images, _ := request["images"].([]any)
	if len(images) == 0 {
		images, _ = request["image_urls"].([]any)
	}
	if len(images) == 0 {
		images, _ = request["image"].([]any)
	}
	result := make([]string, 0, len(images))
	for _, image := range images {
		switch value := image.(type) {
		case string:
			if value = strings.TrimSpace(value); value != "" {
				result = append(result, value)
			}
		case map[string]any:
			if url := grsaiString(value, "url"); url != "" {
				result = append(result, url)
			}
		}
	}
	return result
}

func grsaiString(value map[string]any, key string) string {
	result, _ := value[key].(string)
	return strings.TrimSpace(result)
}

func copyGrsaiImageResponse(w http.ResponseWriter, response *http.Response, channel model.ModelChannel, context aiLogContext, onFailure func()) bool {
	if !service.IsGrsaiChannel(channel) || context.Endpoint != "/images/generations" && context.Endpoint != "/images/edits" {
		return false
	}

	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		writeGrsaiImageError(w, response.StatusCode, "Grsai 图片响应读取失败", onFailure)
		saveAIProxyLog(context, response.StatusCode, "", "Grsai 图片响应读取失败")
		return true
	}
	normalized, message := normalizeGrsaiImageResponse(body)
	if message != "" {
		writeGrsaiImageError(w, http.StatusBadGateway, message, onFailure)
		saveAIProxyLog(context, response.StatusCode, string(body), message)
		return true
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(response.StatusCode)
	_, _ = w.Write(normalized)
	saveAIProxyLog(context, response.StatusCode, string(body), "")
	return true
}

// 将 Grsai 的 results/status 响应整理成通用接口使用的 data[].url，并把未成功或缺少产物的状态转为明确错误。
func normalizeGrsaiImageResponse(body []byte) ([]byte, string) {
	var payload struct {
		Status  string `json:"status"`
		Error   any    `json:"error"`
		Results []struct {
			URL string `json:"url"`
		} `json:"results"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, "Grsai 返回了无法识别的图片响应"
	}
	urls := make([]map[string]string, 0, len(payload.Results))
	for _, result := range payload.Results {
		if value := strings.TrimSpace(result.URL); value != "" {
			urls = append(urls, map[string]string{"url": value})
		}
	}
	if grsaiImageSucceeded(payload.Status) && len(urls) > 0 {
		result, err := json.Marshal(map[string]any{"data": urls})
		if err != nil {
			return nil, "Grsai 图片响应转换失败"
		}
		return result, ""
	}

	message := grsaiImageErrorMessage(payload.Error)
	if message == "" {
		if strings.TrimSpace(payload.Status) == "" || grsaiImageSucceeded(payload.Status) {
			message = "Grsai 图片接口没有返回图片链接"
		} else {
			message = "Grsai 图片任务状态：" + strings.TrimSpace(payload.Status)
		}
	}
	return nil, message
}

func grsaiImageSucceeded(status string) bool {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case "", "succeeded", "success", "completed", "complete", "done":
		return true
	default:
		return false
	}
}

func grsaiImageErrorMessage(value any) string {
	switch result := value.(type) {
	case string:
		return strings.TrimSpace(result)
	case map[string]any:
		if message, ok := result["message"].(string); ok {
			return strings.TrimSpace(message)
		}
	}
	return ""
}

func writeGrsaiImageError(w http.ResponseWriter, status int, message string, onFailure func()) {
	if onFailure != nil {
		onFailure()
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"message": message}})
}
