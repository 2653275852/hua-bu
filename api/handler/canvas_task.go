package handler

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"path/filepath"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"github.com/tigerowo/infinite-canvas/service"
)

func StopCanvasTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	var input struct {
		Kind     string `json:"kind"`
		ID       string `json:"id"`
		Workflow bool   `json:"workflow"`
		Source   string `json:"source"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		Fail(w, "请求参数无效")
		return
	}
	stopped, err := service.StopCanvasTask(user.ID, input.Kind, input.ID, input.Workflow, input.Source)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]bool{"stopped": stopped})
}

func StartGenerationQueueWorker() {
	service.StartGenerationQueueWorker(executeQueuedGenerationJob)
}

// 队列任务复用即时生成的执行函数；视频通过内部请求进入同一代理链路，保持参数转换和任务状态处理一致。
func executeQueuedGenerationJob(ctx context.Context, job model.GenerationJob, payload model.GenerationPayload) service.GenerationExecutionResult {
	user, ok := service.AuthUserByID(job.UserID)
	if !ok {
		return service.GenerationExecutionResult{Status: "failed", Error: "任务用户不存在或已停用"}
	}
	if payload.Endpoint == "workflow" {
		return service.ExecuteQueuedWorkflow(ctx, user, job, payload)
	}
	switch job.Kind {
	case "image":
		task, found, err := service.GetUserCanvasImageTask(job.UserID, job.TaskID)
		if err != nil || !found {
			return service.GenerationExecutionResult{Status: "failed", Error: "图片任务不存在"}
		}
		if task.Status == "cancelled" {
			return service.GenerationExecutionResult{Status: "cancelled"}
		}
		runCanvasImageTask(task, user, payload.Body, payload.ContentType, payload.ChannelID, payload.UserChannelID)
		latest, _, _ := service.GetUserCanvasImageTask(job.UserID, job.TaskID)
		return queuedTaskResult(latest.Status, latest.Error, latest.ErrorDetail)
	case "audio":
		task, found, err := service.GetUserCanvasAudioTask(job.UserID, job.TaskID)
		if err != nil || !found {
			return service.GenerationExecutionResult{Status: "failed", Error: "音频任务不存在"}
		}
		if task.Status == "cancelled" {
			return service.GenerationExecutionResult{Status: "cancelled"}
		}
		runCanvasAudioTask(task, user, payload.Body, payload.ContentType, payload.ChannelID, payload.UserChannelID)
		latest, _, _ := service.GetUserCanvasAudioTask(job.UserID, job.TaskID)
		return queuedTaskResult(latest.Status, latest.Error, latest.ErrorDetail)
	case "video":
		var metadata map[string]string
		_ = json.Unmarshal(payload.Metadata, &metadata)
		request := httptest.NewRequest(http.MethodPost, "http://queue.local/api/v1/videos", bytes.NewReader(payload.Body))
		request = request.WithContext(service.WithUser(ctx, user))
		request.Header.Set("Content-Type", payload.ContentType)
		request.Header.Set("X-Generation-Queue-Execution", "true")
		request.Header.Set("X-Generation-Queue-Task-ID", job.TaskID)
		request.Header.Set("X-Video-Task-Source", metadata["source"])
		request.Header.Set("X-Video-Task-Source-ID", metadata["sourceId"])
		if payload.UserChannelID != "" {
			request.Header.Set(userModelChannelHeader, payload.UserChannelID)
		} else {
			request.Header.Set("X-Model-Channel-ID", payload.ChannelID)
		}
		recorder := httptest.NewRecorder()
		proxyAIVideoTaskRequest(recorder, request)
		latest, found, _ := service.GetUserVideoTask(job.UserID, job.TaskID)
		if found && (latest.Status != "queued" || latest.UpstreamTaskID != "" || latest.UpstreamVideoID != "" || latest.ParameterTranslationSnapshot != "" || latest.VideoURL != "") {
			result := queuedTaskResult(latest.Status, latest.Error, latest.ErrorDetail)
			if !result.Retry && !service.IsFailedVideoTaskStatus(latest.Status) {
				if service.IsCompletedVideoTaskStatus(latest.Status) {
					result.Status = "completed"
				} else {
					result.Status = "waiting"
				}
			}
			return result
		}
		message := readQueueResponseError(recorder.Body.Bytes())
		retry := recorder.Code == 408 || recorder.Code == 429 || recorder.Code >= 500 || strings.Contains(strings.ToLower(message), "429") || strings.Contains(message, "限流")
		if found {
			latest.Status, latest.Error, latest.ErrorDetail, latest.CompletedAt = "failed", firstNonEmpty(message, "视频提交失败"), message, taskTime()
			_, _ = service.UpdateQueuedVideoTask(latest)
		}
		return service.GenerationExecutionResult{Status: "failed", Retry: retry, Error: firstNonEmpty(message, "视频提交失败")}
	default:
		return service.GenerationExecutionResult{Status: "failed", Error: "不支持的生成任务类型"}
	}
}

func readQueueResponseError(payload []byte) string {
	var envelope struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
	}
	if json.Unmarshal(payload, &envelope) == nil && envelope.Code != 0 {
		return strings.TrimSpace(envelope.Msg)
	}
	return ""
}

func queuedTaskResult(status, message, detail string) service.GenerationExecutionResult {
	errorMessage := firstNonEmpty(message, detail)
	lower := strings.ToLower(errorMessage)
	if strings.HasPrefix(detail, "[permanent upstream HTTP ") {
		return service.GenerationExecutionResult{Status: status, Retry: false, Error: errorMessage}
	}
	if strings.HasPrefix(detail, "[retryable upstream HTTP ") {
		return service.GenerationExecutionResult{Status: status, Retry: true, Error: errorMessage}
	}
	retry := strings.Contains(lower, "429") || strings.Contains(lower, "too many requests") || strings.Contains(errorMessage, "限流") || strings.Contains(errorMessage, "请求超时") || strings.Contains(lower, "timeout") || strings.Contains(errorMessage, "AI 接口请求失败") || strings.Contains(errorMessage, "上游服务暂时不可用")
	return service.GenerationExecutionResult{Status: status, Retry: retry, Error: errorMessage}
}

func CreateCanvasImageTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	body, contentType, endpoint, source, nodeID, sourceID, clientTaskID, prompt, channelID, err := readCanvasTaskAIRequest(r, "/images/generations")
	if err != nil {
		failGenerationError(w, r, err)
		return
	}
	modelName := readAIModelFromBody(body, contentType)
	if strings.TrimSpace(modelName) == "" {
		Fail(w, "缺少模型名称")
		return
	}
	channelID = firstNonEmpty(channelID, r.Header.Get("X-Model-Channel-ID"))
	userChannelID := r.Header.Get(userModelChannelHeader)
	if strings.TrimSpace(channelID) == "" && strings.TrimSpace(userChannelID) == "" {
		Fail(w, "缺少模型渠道")
		return
	}
	channel, resolvedUserChannelID, err := selectAIRequestChannel(user, modelName, channelID, userChannelID, true)
	if err != nil {
		log.Printf("canvas image task select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	if strings.HasPrefix(contentType, "application/json") {
		body, err = service.ArchiveAIReferenceJSON(service.WithUser(r.Context(), user), body)
		if err != nil {
			failGenerationError(w, r, fmt.Errorf("参考素材必须先保存对象存储：%w", err))
			return
		}
	}
	task, err := service.CreateCanvasImageTask(service.CanvasImageTaskCreateInput{
		UserID:          user.ID,
		UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		Source:          source,
		SourceID:        sourceID,
		NodeID:          nodeID,
		ClientTaskID:    clientTaskID,
		Model:           modelName,
		ChannelID:       channel.ID,
		UserChannelID:   resolvedUserChannelID,
		ChannelName:     channel.Name,
		Prompt:          prompt,
		GenerationType:  strings.TrimPrefix(endpoint, "/images/"),
		Endpoint:        endpoint,
		ContentType:     contentType,
		RequestBody:     summarizeAIRequest(body, contentType),
		QueueChannel:    channel,
		QueuePayload:    &model.GenerationPayload{Endpoint: endpoint, ContentType: contentType, Body: body, ChannelID: channel.ID, UserChannelID: resolvedUserChannelID},
	})
	if err != nil {
		log.Printf("create canvas image task failed: user=%s err=%v", user.ID, err)
		var limitError model.GenerationConcurrencyLimitError
		if errors.As(err, &limitError) {
			Fail(w, limitError.SafeMessage())
		} else {
			failGenerationError(w, r, err)
		}
		return
	}
	OK(w, service.CanvasImageTaskResponse(task))
}

func GetCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	task, found, err := service.GetUserCanvasImageTask(user.ID, id)
	if err != nil {
		log.Printf("read canvas image task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	if !found {
		Fail(w, "图片任务不存在")
		return
	}
	OK(w, service.CanvasImageTaskResponse(task))
}

func RecoverCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	task, found, err := service.GetUserCanvasImageTask(user.ID, id)
	if err != nil || !found {
		Fail(w, "图片任务不存在")
		return
	}
	if task.Status == "completed" && strings.HasPrefix(task.StorageKey, "server:") {
		OK(w, service.CanvasImageTaskResponse(task))
		return
	}
	if !strings.Contains(task.Error, "保存") && !strings.Contains(task.ErrorDetail, "保存") {
		Fail(w, "该任务不是结果保存失败，不能直接恢复")
		return
	}
	claimed, err := repository.ClaimCanvasImageTaskRecovery(user.ID, id)
	if err != nil {
		log.Printf("claim canvas image recovery failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "图片恢复任务暂时不可用")
		return
	}
	if !claimed {
		Fail(w, "该图片任务正在恢复或没有可恢复的原始结果")
		return
	}
	task, found, err = service.GetUserCanvasImageTask(user.ID, id)
	if err != nil || !found {
		Fail(w, "图片任务不存在")
		return
	}
	var response struct {
		ImageURLs []string `json:"image_urls"`
	}
	if err := json.Unmarshal([]byte(task.ResponseBody), &response); err != nil || len(response.ImageURLs) == 0 {
		saveFailedCanvasImageTask(task, "图片已生成，但原始结果已不可恢复", "保存失败任务没有可复用的原始图片地址")
		Fail(w, "未找到可复用的原始图片结果，请确认后再重新生成")
		return
	}
	ctx, cleanup, err := service.CanvasTaskContext("image", task.UserID, task.ID)
	if err != nil {
		saveFailedCanvasImageTask(task, "图片结果恢复失败", err.Error())
		Fail(w, "图片结果恢复失败")
		return
	}
	defer cleanup()
	if err := completeCanvasImageTask(ctx, &task, user, response.ImageURLs, len(response.ImageURLs) > 1); err != nil {
		log.Printf("recover canvas image task failed: id=%s err=%v", task.ID, err)
		saveFailedCanvasImageTask(task, "图片已生成，但结果保存失败："+err.Error(), err.Error())
		Fail(w, "原图片仍未保存成功，请稍后再次尝试恢复")
		return
	}
	OK(w, service.CanvasImageTaskResponse(task))
}

func UserCanvasImageTasks(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	tasks, err := service.ListUserCanvasImageTasks(user.ID, readCanvasTaskSources(r), 100)
	if err != nil {
		log.Printf("list canvas image tasks failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, tasks)
}

func BatchCanvasImageTasks(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	var request struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "图片任务参数无效")
		return
	}
	tasks, err := service.BatchUserCanvasImageTasks(user.ID, request.IDs)
	if err != nil {
		log.Printf("batch canvas image tasks failed: user=%s err=%v", user.ID, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, tasks)
}

func DeleteUserCanvasImageTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	if strings.TrimSpace(id) == "" {
		Fail(w, "图片任务不存在")
		return
	}
	if err := service.DeleteUserCanvasImageTask(user.ID, id); err != nil {
		log.Printf("delete canvas image task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	OK(w, map[string]any{"deleted": true})
}

func CreateCanvasAudioTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	body, contentType, endpoint, _, nodeID, sourceID, clientTaskID, prompt, channelID, err := readCanvasTaskAIRequest(r, "/audio/speech")
	if err != nil {
		failGenerationError(w, r, err)
		return
	}
	modelName := readAIModelFromBody(body, contentType)
	if strings.TrimSpace(modelName) == "" {
		Fail(w, "缺少模型名称")
		return
	}
	channelID = firstNonEmpty(channelID, r.Header.Get("X-Model-Channel-ID"))
	userChannelID := r.Header.Get(userModelChannelHeader)
	if strings.TrimSpace(channelID) == "" && strings.TrimSpace(userChannelID) == "" {
		Fail(w, "缺少模型渠道")
		return
	}
	channel, resolvedUserChannelID, err := selectAIRequestChannel(user, modelName, channelID, userChannelID, true)
	if err != nil {
		log.Printf("canvas audio task select channel failed: model=%s err=%v", modelName, err)
		failAIChannelSelect(w, err, "AI 接口请求失败")
		return
	}
	if endpoint == "/audio/speech" && strings.HasPrefix(contentType, "application/json") {
		body, err = service.PrepareSpeechRequest(channel, modelName, body)
		if err != nil {
			failGenerationError(w, r, err)
			return
		}
	}
	if strings.HasPrefix(contentType, "application/json") {
		body, err = service.ArchiveAIReferenceJSON(service.WithUser(r.Context(), user), body)
		if err != nil {
			failGenerationError(w, r, fmt.Errorf("参考素材必须先保存对象存储：%w", err))
			return
		}
	}
	task, err := service.CreateCanvasAudioTask(service.CanvasAudioTaskCreateInput{
		UserID:          user.ID,
		UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		SourceID:        sourceID,
		NodeID:          nodeID,
		ClientTaskID:    clientTaskID,
		Model:           modelName,
		ChannelID:       channel.ID,
		UserChannelID:   resolvedUserChannelID,
		ChannelName:     channel.Name,
		Prompt:          prompt,
		Endpoint:        endpoint,
		ContentType:     contentType,
		RequestBody:     summarizeAIRequest(body, contentType),
		QueueChannel:    channel,
		QueuePayload:    &model.GenerationPayload{Endpoint: endpoint, ContentType: contentType, Body: body, ChannelID: channel.ID, UserChannelID: resolvedUserChannelID},
	})
	if err != nil {
		log.Printf("create canvas audio task failed: user=%s err=%v", user.ID, err)
		var limitError model.GenerationConcurrencyLimitError
		if errors.As(err, &limitError) {
			Fail(w, limitError.SafeMessage())
		} else {
			failGenerationError(w, r, err)
		}
		return
	}
	OK(w, service.CanvasAudioTaskResponse(task))
}

func CreateCanvasSingingVoiceTask(w http.ResponseWriter, r *http.Request) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "请先登录")
		return
	}
	var input service.SoulXSingerConversionInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&input); err != nil {
		Fail(w, "歌声转换请求格式无效")
		return
	}
	if err := service.ValidateSoulXSingerConversionInput(user.ID, input); err != nil {
		Fail(w, err.Error())
		return
	}
	soulxSettings, err := service.SoulXSingerRuntimeSettings()
	if err != nil {
		FailError(w, err)
		return
	}
	if soulxSettings.Enabled == nil || !*soulxSettings.Enabled {
		Fail(w, "歌声音色转换服务当前未启用")
		return
	}
	body, err := json.Marshal(input)
	if err != nil {
		Fail(w, "歌声转换请求格式无效")
		return
	}
	channelID := service.SoulXSingerChannelID
	channel := model.ModelChannel{
		ID: channelID, Name: service.SoulXSingerModel, Concurrency: soulxSettings.Concurrency,
		ModelConcurrency: map[string]int{service.SoulXSingerModel: soulxSettings.Concurrency},
	}
	endpoint := service.CanvasSingingVoiceConversionEndpoint
	task, err := service.CreateCanvasAudioTask(service.CanvasAudioTaskCreateInput{
		UserID: user.ID, UserDisplayName: firstNonEmpty(user.DisplayName, user.Username),
		SourceID:     strings.TrimSpace(r.Header.Get("X-Canvas-Source-ID")),
		NodeID:       strings.TrimSpace(r.Header.Get("X-Canvas-Node-ID")),
		ClientTaskID: strings.TrimSpace(r.Header.Get("X-Canvas-Task-ID")),
		Model:        service.SoulXSingerModel, ChannelID: channelID, ChannelName: service.SoulXSingerModel,
		Prompt: "将原唱转换为目标音色", Endpoint: endpoint, ContentType: "application/json", RequestBody: string(body),
		QueueChannel: channel,
		QueuePayload: &model.GenerationPayload{Endpoint: endpoint, ContentType: "application/json", Body: body, ChannelID: channelID},
	})
	if err != nil {
		failGenerationError(w, r, err)
		return
	}
	OK(w, service.CanvasAudioTaskResponse(task))
}

func GetCanvasAudioTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "未登录或权限不足")
		return
	}
	task, found, err := service.GetUserCanvasAudioTask(user.ID, id)
	if err != nil {
		log.Printf("read canvas audio task failed: user=%s id=%s err=%v", user.ID, id, err)
		Fail(w, "AI 接口请求失败")
		return
	}
	if !found {
		Fail(w, "音频任务不存在")
		return
	}
	OK(w, service.CanvasAudioTaskResponse(task))
}

func runCanvasImageTask(task model.CanvasImageTask, user model.AuthUser, body []byte, contentType string, channelID string, userChannelID string) {
	ctx, cleanup, err := service.CanvasTaskContext("image", task.UserID, task.ID)
	if err != nil {
		return
	}
	defer cleanup()
	current := taskTime()
	task.Status = "processing"
	task.Progress = 10
	task.StartedAt = current
	task, _ = service.SaveCanvasImageTask(task)

	payload, status, responseContentType, err := executeCanvasAIRequest(ctx, user, task.Endpoint, body, contentType, channelID, userChannelID, func(progress int) {
		if progress > task.Progress {
			task.Progress = min(progress, 99)
			task, _ = service.SaveCanvasImageTask(task)
		}
	})
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		saveFailedCanvasImageTask(task, err.Error(), err.Error())
		return
	}
	if status >= http.StatusBadRequest {
		message := readUpstreamAIErrorMessage(payload, status)
		saveFailedCanvasImageTask(task, message, string(payload))
		return
	}
	if message := readWrappedTaskError(payload); message != "" {
		saveFailedCanvasImageTask(task, message, string(payload))
		return
	}
	translationInput, _ := service.ReadParameterTranslationInput(body)
	collectAll := translationInput != nil || allAIProtocolImageResults(task.Model)
	imageURLs, mimeType, bytes, err := imageURLsFromAIResponse(payload, responseContentType, collectAll, task.Endpoint == "/chat/completions")
	if err != nil {
		saveFailedCanvasImageTask(task, err.Error(), string(payload))
		return
	}
	task.MimeType = mimeType
	task.Bytes = bytes
	if err := completeCanvasImageTask(ctx, &task, user, imageURLs, collectAll); err != nil {
		log.Printf("complete canvas image task failed: id=%s err=%v", task.ID, err)
		saveFailedCanvasImageTask(task, "图片已生成，但结果保存失败："+err.Error(), err.Error())
	}
}

func completeCanvasImageTask(ctx context.Context, task *model.CanvasImageTask, user model.AuthUser, imageURLs []string, collectAll bool) error {
	// 先保存上游返回地址，若随后归档到对象存储失败，仍能从任务记录中定位原始结果。
	raw, _ := json.Marshal(map[string]any{"image_urls": imageURLs})
	task.ResponseBody = summarizeAIRequest(raw, "application/json")
	if _, err := service.SaveCanvasImageTask(*task); err != nil {
		return err
	}
	storageContext := service.WithUser(ctx, user)
	task.StorageKey = ""
	var imageStorage []map[string]any
	archived := make([]string, len(imageURLs))
	for index, source := range imageURLs {
		object, err := service.ArchiveMediaSource(storageContext, source, "image")
		if err != nil {
			return fmt.Errorf("第 %d 张图片保存对象存储失败：%w", index+1, err)
		}
		archived[index] = object.URL
		imageStorage = append(imageStorage, map[string]any{"url": object.URL, "storageKey": object.StorageKey, "bytes": object.Bytes, "mimeType": object.MimeType, "width": object.Width, "height": object.Height})
		if index == 0 {
			task.StorageKey, task.MimeType, task.Bytes = object.StorageKey, object.MimeType, object.Bytes
			task.Width, task.Height = object.Width, object.Height
		}
	}
	if len(archived) == 0 {
		return errors.New("没有可保存的图片结果")
	}
	imageURLs = archived
	task.Status, task.Progress, task.CompletedAt = "completed", 100, taskTime()
	task.ImageURL = imageURLs[0]
	if collectAll {
		task.ImageURLs = imageURLs
	}
	if len(imageStorage) > 0 {
		raw, _ := json.Marshal(map[string]any{"image_urls": imageURLs, "imageStorage": imageStorage})
		task.ResponseBody = string(raw)
	}
	task.Error = ""
	task.ErrorDetail = ""
	_, err := service.SaveCanvasImageTask(*task)
	return err
}

// 不同音频提供方可能返回二进制文件或临时 URL；任务完成前统一归档并记录持久地址，避免节点依赖短期上游链接。
func runCanvasAudioTask(task model.CanvasAudioTask, user model.AuthUser, body []byte, contentType string, channelID string, userChannelID string) {
	ctx, cleanup, err := service.CanvasTaskContext("audio", task.UserID, task.ID)
	if err != nil {
		return
	}
	defer cleanup()
	current := taskTime()
	task.Status = "processing"
	task.Progress = 10
	task.StartedAt = current
	task, _ = service.SaveCanvasAudioTask(task)

	var payload []byte
	var status int
	var responseContentType string
	if task.Endpoint == service.CanvasSingingVoiceConversionEndpoint {
		var conversionInput service.SoulXSingerConversionInput
		if err := json.Unmarshal(body, &conversionInput); err != nil {
			saveFailedCanvasAudioTask(task, "歌声转换任务参数无效", err.Error())
			return
		}
		task.Progress = 20
		task, _ = service.SaveCanvasAudioTask(task)
		payload, err = service.ConvertSoulXSinger(ctx, user.ID, conversionInput)
		responseContentType = "audio/wav"
		if err == nil {
			status = http.StatusOK
		}
	} else {
		channel, _, channelErr := selectAIRequestChannel(user, task.Model, channelID, userChannelID, false)
		if channelErr == nil && service.IsIndexTTS2Channel(channel) && task.Endpoint == "/audio/speech" {
			credits := 0.0
			if strings.TrimSpace(userChannelID) == "" {
				credits, err = service.ModelCost(task.Model)
				if err == nil {
					credits *= readAIRequestUnits(body, contentType, false)
				}
				if err == nil && credits > 0 {
					err = service.ConsumeUserCredits(user.ID, task.Model, credits, "/v1/tts/jobs")
					task.Credits = credits
					task, _ = service.SaveCanvasAudioTask(task)
				}
			}
			if err != nil {
				saveFailedCanvasAudioTask(task, err.Error(), err.Error())
				return
			}
			payload, responseContentType, err = service.GenerateIndexTTS2Queued(ctx, channel, task.Model, body, func(update service.IndexTTS2Job) {
				if ctx.Err() != nil {
					return
				}
				providerStatus := strings.ToLower(strings.TrimSpace(update.Status))
				switch providerStatus {
				case "queued", "waiting_for_result_slot":
					task.Status = "queued"
				case "running", "downloading", "completed":
					task.Status = "processing"
				}
				if update.Progress > task.Progress {
					task.Progress = min(update.Progress, 99)
				}
				if task.Progress < 10 {
					task.Progress = 10
				}
				snapshot, _ := json.Marshal(map[string]any{
					"provider": "indextts2", "task_id": update.TaskID, "status": providerStatus,
					"progress": update.Progress, "queue_position": update.QueuePosition,
				})
				task.ResponseBody = string(snapshot)
				task, _ = service.SaveCanvasAudioTask(task)
			})
			if err != nil && credits > 0 && ctx.Err() == nil {
				if refundErr := service.RefundUserCredits(user.ID, task.Model, credits, "/v1/tts/jobs"); refundErr != nil {
					log.Printf("refund IndexTTS2 audio task credits failed: task=%s err=%v", task.ID, refundErr)
				}
			}
			if err == nil {
				status = http.StatusOK
			}
		} else {
			payload, status, responseContentType, err = executeCanvasAIRequest(ctx, user, task.Endpoint, body, contentType, channelID, userChannelID, func(progress int) {
				if progress > task.Progress {
					task.Progress = min(progress, 99)
					task, _ = service.SaveCanvasAudioTask(task)
				}
			})
		}
	}
	if ctx.Err() != nil {
		return
	}
	if err != nil {
		saveFailedCanvasAudioTask(task, err.Error(), err.Error())
		return
	}
	if status >= http.StatusBadRequest {
		message := readUpstreamAIErrorMessage(payload, status)
		detail := string(payload)
		if status < 500 && status != 408 && status != 429 {
			detail = fmt.Sprintf("[permanent upstream HTTP %d] %s", status, detail)
		} else {
			detail = fmt.Sprintf("[retryable upstream HTTP %d] %s", status, detail)
		}
		saveFailedCanvasAudioTask(task, message, detail)
		return
	}
	if message := readWrappedTaskError(payload); message != "" {
		saveFailedCanvasAudioTask(task, message, string(payload))
		return
	}
	mimeType := strings.TrimSpace(strings.Split(responseContentType, ";")[0])
	if mimeType == "" {
		mimeType = strings.TrimSpace(http.DetectContentType(payload))
	}
	if strings.Contains(mimeType, "json") {
		var result struct {
			Provider string `json:"provider"`
			AudioURL string `json:"audio_url"`
			MimeType string `json:"mime_type"`
		}
		if json.Unmarshal(payload, &result) == nil && result.AudioURL != "" && (result.Provider == "parameter-translation" || (service.AutoDLModelKind(task.Model) == "audio" && result.Provider == service.ModelChannelProtocolAutoDL)) {
			stored, err := service.ArchiveMediaSource(service.WithUser(ctx, user), result.AudioURL, "audio")
			if err != nil {
				saveFailedCanvasAudioTask(task, "音频已生成，但保存对象存储失败："+err.Error(), err.Error())
				return
			}
			task.Status, task.Progress, task.CompletedAt = "completed", 100, taskTime()
			task.AudioURL, task.StorageKey, task.MimeType, task.Bytes, task.MediaDurationMs = stored.URL, stored.StorageKey, stored.MimeType, stored.Bytes, stored.MediaDurationMs
			task.ResponseBody = "[archived audio]"
			task.Error, task.ErrorDetail = "", ""
			if _, err := service.SaveCanvasAudioTask(task); err != nil {
				saveFailedCanvasAudioTask(task, "音频保存任务失败", err.Error())
			}
			return
		}
		saveFailedCanvasAudioTask(task, "音频接口没有返回音频文件", string(payload))
		return
	}
	if task.ContentType != "" && strings.HasPrefix(task.ContentType, "audio/") {
		mimeType = task.ContentType
	}
	task.Status = "completed"
	task.Progress = 100
	task.CompletedAt = taskTime()
	task.ResponseBody = "[binary audio]"
	task.AudioURL = "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(payload)
	task.StorageKey = ""
	task.MimeType = mimeType
	task.Bytes = int64(len(payload))
	stored, err := service.ArchiveMediaSource(service.WithUser(ctx, user), task.AudioURL, "audio")
	if err != nil {
		saveFailedCanvasAudioTask(task, "音频已生成，但保存对象存储失败："+err.Error(), err.Error())
		return
	}
	task.AudioURL, task.StorageKey, task.MimeType, task.Bytes, task.MediaDurationMs = stored.URL, stored.StorageKey, stored.MimeType, stored.Bytes, stored.MediaDurationMs
	task.Error = ""
	task.ErrorDetail = ""
	if _, err := service.SaveCanvasAudioTask(task); err != nil {
		log.Printf("save completed canvas audio task failed: id=%s err=%v", task.ID, err)
		saveFailedCanvasAudioTask(task, "音频已生成，但保存任务结果失败", err.Error())
	}
}

func executeCanvasAIRequest(ctx context.Context, user model.AuthUser, endpoint string, body []byte, contentType string, channelID string, userChannelID string, onProgress ...func(int)) ([]byte, int, string, error) {
	request := httptest.NewRequest(http.MethodPost, "http://canvas.local/api/v1"+endpoint, bytes.NewReader(body))
	request = request.WithContext(service.WithUser(ctx, user))
	request.Header.Set("X-Canvas-Node-Request", "true")
	if len(onProgress) > 0 {
		request = request.WithContext(context.WithValue(request.Context(), parameterTranslationProgressKey{}, onProgress[0]))
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	if strings.TrimSpace(userChannelID) != "" {
		request.Header.Set(userModelChannelHeader, userChannelID)
	} else if strings.TrimSpace(channelID) != "" {
		request.Header.Set("X-Model-Channel-ID", channelID)
	}
	recorder := httptest.NewRecorder()
	proxyAIRequest(recorder, request, endpoint)
	response := recorder.Result()
	defer response.Body.Close()
	payload, _ := io.ReadAll(io.LimitReader(response.Body, 32*1024*1024))
	return payload, response.StatusCode, response.Header.Get("Content-Type"), nil
}

func saveFailedCanvasImageTask(task model.CanvasImageTask, message string, detail string) {
	task.ImageURL, task.ImageURLs, task.StorageKey = "", nil, ""
	task.Status = "failed"
	task.CompletedAt = taskTime()
	task.Error = firstNonEmpty(message, "图片生成失败")
	task.ErrorDetail = detail
	if _, err := service.SaveCanvasImageTask(task); err != nil {
		log.Printf("save failed canvas image task failed: id=%s err=%v", task.ID, err)
	}
}

func saveFailedCanvasAudioTask(task model.CanvasAudioTask, message string, detail string) {
	task.AudioURL, task.StorageKey, task.ResponseBody = "", "", ""
	task.Status = "failed"
	task.CompletedAt = taskTime()
	task.Error = firstNonEmpty(message, "音频生成失败")
	task.ErrorDetail = detail
	if _, err := service.SaveCanvasAudioTask(task); err != nil {
		log.Printf("save failed canvas audio task failed: id=%s err=%v", task.ID, err)
	}
}

// 画布会以 JSON 包装或 multipart 上传任务；这里拆出画布追踪字段，只把生成参数和文件转发给模型接口。
func readCanvasTaskAIRequest(r *http.Request, fallbackEndpoint string) ([]byte, string, string, string, string, string, string, string, string, error) {
	contentType := r.Header.Get("Content-Type")
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, "", "", "", "", "", "", "", "", err
	}
	if strings.HasPrefix(contentType, "multipart/form-data") {
		body, cleanedContentType, meta, err := stripCanvasTaskMultipartFields(raw, contentType, strings.HasPrefix(fallbackEndpoint, "/images/"))
		if err != nil {
			return nil, "", "", "", "", "", "", "", "", err
		}
		endpoint := firstNonEmpty(meta["_canvas_endpoint"], fallbackEndpoint)
		return body, cleanedContentType, endpoint, meta["_canvas_source"], meta["_canvas_node_id"], meta["_canvas_source_id"], meta["_canvas_task_id"], meta["_canvas_prompt"], meta["_canvas_channel_id"], nil
	}
	var wrapper struct {
		Endpoint     string          `json:"endpoint"`
		Source       string          `json:"source"`
		NodeID       string          `json:"nodeId"`
		SourceID     string          `json:"sourceId"`
		ClientTaskID string          `json:"clientTaskId"`
		TaskID       string          `json:"taskId"`
		Prompt       string          `json:"prompt"`
		ChannelID    string          `json:"channelId"`
		RequestBody  json.RawMessage `json:"requestBody"`
		Request      json.RawMessage `json:"request"`
	}
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		return nil, "", "", "", "", "", "", "", "", err
	}
	body := wrapper.RequestBody
	if len(body) == 0 {
		body = wrapper.Request
	}
	if len(body) == 0 {
		return nil, "", "", "", "", "", "", "", "", errors.New("任务请求体不能为空")
	}
	endpoint := firstNonEmpty(wrapper.Endpoint, fallbackEndpoint)
	return body, "application/json", endpoint, wrapper.Source, wrapper.NodeID, wrapper.SourceID, firstNonEmpty(wrapper.ClientTaskID, wrapper.TaskID), wrapper.Prompt, wrapper.ChannelID, nil
}

func stripCanvasTaskMultipartFields(raw []byte, contentType string, normalizeImages bool) ([]byte, string, map[string]string, error) {
	_, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		return nil, "", nil, err
	}
	form, err := multipart.NewReader(bytes.NewReader(raw), params["boundary"]).ReadForm(256 << 20)
	if err != nil {
		return nil, "", nil, err
	}
	defer form.RemoveAll()
	var buffer bytes.Buffer
	writer := multipart.NewWriter(&buffer)
	meta := map[string]string{}
	for key, values := range form.Value {
		if strings.HasPrefix(key, "_canvas_") {
			if len(values) > 0 {
				meta[key] = values[0]
			}
			continue
		}
		for _, value := range values {
			_ = writer.WriteField(key, value)
		}
	}
	for key, files := range form.File {
		for _, header := range files {
			if err := writeCanvasTaskMultipartFile(writer, key, header, normalizeImages); err != nil {
				_ = writer.Close()
				return nil, "", nil, err
			}
		}
	}
	if err := writer.Close(); err != nil {
		return nil, "", nil, err
	}
	return buffer.Bytes(), writer.FormDataContentType(), meta, nil
}

func writeCanvasTaskMultipartFile(writer *multipart.Writer, field string, header *multipart.FileHeader, normalizeImage bool) error {
	file, err := header.Open()
	if err != nil {
		return err
	}
	defer file.Close()
	reader := io.Reader(file)
	mimeType, extension := "", ""
	if normalizeImage {
		buffered := bufio.NewReaderSize(file, 512)
		head, _ := buffered.Peek(512)
		mimeType, extension = canvasTaskImageType(head)
		reader = buffered
	}
	var part io.Writer
	if mimeType == "" {
		part, err = writer.CreateFormFile(field, header.Filename)
	} else {
		filename := strings.TrimSuffix(header.Filename, filepath.Ext(header.Filename))
		if filename == "" {
			filename = "reference"
		}
		partHeader := make(textproto.MIMEHeader)
		partHeader.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": field, "filename": filename + extension}))
		partHeader.Set("Content-Type", mimeType)
		part, err = writer.CreatePart(partHeader)
	}
	if err != nil {
		return err
	}
	_, err = io.Copy(part, reader)
	return err
}

func canvasTaskImageType(data []byte) (string, string) {
	switch http.DetectContentType(data) {
	case "image/jpeg":
		return "image/jpeg", ".jpg"
	case "image/png":
		return "image/png", ".png"
	case "image/webp":
		return "image/webp", ".webp"
	default:
		return "", ""
	}
}

func readAIModelFromBody(body []byte, contentType string) string {
	if strings.HasPrefix(contentType, "multipart/form-data") {
		return readMultipartModel(body, contentType)
	}
	var payload struct {
		Model string `json:"model"`
	}
	_ = json.Unmarshal(body, &payload)
	return strings.TrimSpace(payload.Model)
}

func readWrappedTaskError(payload []byte) string {
	var root struct {
		Code  *int   `json:"code"`
		Msg   string `json:"msg"`
		Error any    `json:"error"`
		Data  any    `json:"data"`
	}
	if len(payload) == 0 || json.Unmarshal(payload, &root) != nil {
		return ""
	}
	if root.Code != nil && *root.Code != 0 {
		return firstNonEmpty(root.Msg, "AI 接口请求失败")
	}
	if root.Error != nil {
		if errMap, ok := root.Error.(map[string]any); ok {
			return firstNonEmpty(toStringSafe(errMap["message"]), toStringSafe(errMap["msg"]), toStringSafe(root.Error))
		}
		return toStringSafe(root.Error)
	}
	return ""
}

func imageBytesFromAIResponse(payload []byte) ([]byte, string, error) {
	candidates, err := imageCandidatesFromAIResponse(payload, "", false)
	if err != nil {
		return nil, "", err
	}
	for _, candidate := range candidates {
		data, mimeType, err := imageCandidateBytes(candidate)
		if err == nil && len(data) > 0 {
			return data, mimeType, nil
		}
	}
	return nil, "", errors.New("图片接口没有返回图片")
}

func imageURLsFromAIResponse(payload []byte, contentType string, collectAll bool, includeChatImages bool) ([]string, string, int64, error) {
	candidates, err := imageCandidatesFromAIResponse(payload, contentType, includeChatImages)
	if err != nil {
		return nil, "", 0, err
	}
	urls := make([]string, 0, len(candidates))
	seen := map[string]bool{}
	firstMimeType := ""
	var firstBytes int64
	for _, candidate := range candidates {
		url := candidate
		mimeType := ""
		var bytes int64
		if !strings.HasPrefix(candidate, "http://") && !strings.HasPrefix(candidate, "https://") {
			data, detectedMimeType, err := imageCandidateBytes(candidate)
			if err != nil || len(data) == 0 {
				continue
			}
			mimeType = detectedMimeType
			bytes = int64(len(data))
			if !strings.HasPrefix(candidate, "data:image/") {
				url = "data:" + mimeType + ";base64," + candidate
			}
		}
		if seen[url] {
			continue
		}
		seen[url] = true
		urls = append(urls, url)
		if len(urls) == 1 {
			firstMimeType = mimeType
			firstBytes = bytes
		}
		if !collectAll {
			return urls, firstMimeType, firstBytes, nil
		}
	}
	if len(urls) == 0 {
		return nil, "", 0, errors.New("图片接口没有返回图片")
	}
	return urls, firstMimeType, firstBytes, nil
}

type serverSentJSONEvent struct {
	name string
	data any
}

// 部分图像模型以 SSE 分段返回图片，普通 JSON 与事件流都归一为候选列表供后续去重和归档。
func imageCandidatesFromAIResponse(payload []byte, contentType string, includeChatImages bool) ([]string, error) {
	if !isServerSentEventResponse(payload, contentType) {
		var root any
		if err := json.Unmarshal(payload, &root); err != nil {
			return nil, err
		}
		return collectImageCandidates(root, 0, includeChatImages), nil
	}

	events, err := parseServerSentJSONEvents(payload)
	if err != nil {
		return nil, err
	}
	var candidates []string
	for index := len(events) - 1; index >= 0; index-- {
		event := events[index]
		encoded, _ := json.Marshal(event.data)
		if message := readWrappedTaskError(encoded); message != "" {
			return nil, errors.New(message)
		}
		if strings.EqualFold(event.name, "error") {
			return nil, errors.New("图片流式接口返回错误")
		}
		candidates = append(candidates, collectImageCandidates(event.data, 0, includeChatImages)...)
	}
	return candidates, nil
}

func isServerSentEventResponse(payload []byte, contentType string) bool {
	if strings.Contains(strings.ToLower(contentType), "text/event-stream") {
		return true
	}
	trimmed := bytes.TrimSpace(payload)
	return bytes.HasPrefix(trimmed, []byte("event:")) || bytes.HasPrefix(trimmed, []byte("data:"))
}

func parseServerSentJSONEvents(payload []byte) ([]serverSentJSONEvent, error) {
	normalized := strings.ReplaceAll(string(payload), "\r\n", "\n")
	events := make([]serverSentJSONEvent, 0)
	for _, block := range strings.Split(normalized, "\n\n") {
		name := ""
		dataLines := make([]string, 0)
		for _, line := range strings.Split(block, "\n") {
			switch {
			case strings.HasPrefix(line, "event:"):
				name = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				dataLines = append(dataLines, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
			}
		}
		data := strings.TrimSpace(strings.Join(dataLines, "\n"))
		if data == "" || data == "[DONE]" {
			continue
		}
		var decoded any
		if err := json.Unmarshal([]byte(data), &decoded); err != nil {
			return nil, err
		}
		events = append(events, serverSentJSONEvent{name: name, data: decoded})
	}
	if len(events) == 0 {
		return nil, errors.New("图片流式接口没有返回可解析事件")
	}
	return events, nil
}

// 只沿已知响应字段递归提取图片，并限制深度，避免把无关文本中的长字符串误当成图片数据。
func collectImageCandidates(value any, depth int, includeChatImages bool) []string {
	if depth > 7 || value == nil {
		return nil
	}
	switch typed := value.(type) {
	case string:
		text := strings.TrimSpace(typed)
		if strings.HasPrefix(text, "http://") || strings.HasPrefix(text, "https://") || strings.HasPrefix(text, "data:image/") || looksLikeBase64(text) {
			return []string{text}
		}
	case []any:
		var result []string
		for _, item := range typed {
			result = append(result, collectImageCandidates(item, depth+1, includeChatImages)...)
		}
		return result
	case map[string]any:
		keys := []string{"url", "b64_json", "partial_image_b64", "image_url", "image", "image_data", "base64", "inlineData", "parts", "content", "candidates", "result", "response", "data", "output"}
		if includeChatImages {
			keys = append(keys, "choices", "message", "images")
		}
		var result []string
		for _, key := range keys {
			result = append(result, collectImageCandidates(typed[key], depth+1, includeChatImages)...)
		}
		return result
	}
	return nil
}

func imageCandidateBytes(value string) ([]byte, string, error) {
	return imageCandidateBytesContext(context.Background(), value)
}

func imageCandidateBytesContext(ctx context.Context, value string) ([]byte, string, error) {
	if strings.HasPrefix(value, "http://") || strings.HasPrefix(value, "https://") {
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, value, nil)
		if err != nil {
			return nil, "", err
		}
		response, err := service.SafeProxyHTTPClient().Do(request)
		if err != nil {
			return nil, "", err
		}
		defer response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return nil, "", errors.New(response.Status)
		}
		data, err := io.ReadAll(io.LimitReader(response.Body, 32*1024*1024+1))
		if err != nil {
			return nil, "", err
		}
		if len(data) > 32*1024*1024 {
			return nil, "", errors.New("图片超过 32MB")
		}
		return data, http.DetectContentType(data), nil
	}
	if strings.HasPrefix(value, "data:image/") {
		parts := strings.SplitN(value, ",", 2)
		if len(parts) != 2 {
			return nil, "", errors.New("无效图片 data url")
		}
		mimeType := strings.TrimPrefix(strings.Split(strings.TrimPrefix(parts[0], "data:"), ";")[0], " ")
		data, err := base64.StdEncoding.DecodeString(parts[1])
		return data, mimeType, err
	}
	data, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return nil, "", err
	}
	return data, http.DetectContentType(data), nil
}

func imageSize(data []byte) (int, int) {
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0
	}
	return config.Width, config.Height
}

func taskTime() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func readCanvasTaskSources(r *http.Request) []string {
	values := r.URL.Query()["source"]
	result := make([]string, 0, len(values))
	for _, value := range values {
		for _, item := range strings.Split(value, ",") {
			if strings.TrimSpace(item) != "" {
				result = append(result, strings.TrimSpace(item))
			}
		}
	}
	return result
}
