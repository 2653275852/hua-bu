// 文件职责：创建、保存和投影画布音频任务，统一处理普通/工作流队列、额度扣除、播放元数据和安全错误。
package service

import (
	"encoding/json"
	"strings"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type CanvasAudioTaskCreateInput struct {
	UserID          string
	UserDisplayName string
	SourceID        string
	NodeID          string
	ClientTaskID    string
	Model           string
	ChannelID       string
	UserChannelID   string
	ChannelName     string
	WorkflowRef     string
	Credits         float64
	BillingName     string
	BillingPath     string
	Prompt          string
	Endpoint        string
	ContentType     string
	RequestBody     string
	QueueChannel    model.ModelChannel
	QueuePayload    *model.GenerationPayload
}

// 先固定客户端任务 ID，再按普通生成或工作流扣费路径原子创建业务任务和队列项。
func CreateCanvasAudioTask(input CanvasAudioTaskCreateInput) (model.CanvasAudioTask, error) {
	current := now()
	task := model.CanvasAudioTask{
		ID:              firstVideoTaskValue(input.ClientTaskID, "canvas_audio_task_"+uuid.NewString()),
		UserID:          strings.TrimSpace(input.UserID),
		UserDisplayName: strings.TrimSpace(input.UserDisplayName),
		Source:          "canvas",
		SourceID:        strings.TrimSpace(input.SourceID),
		NodeID:          strings.TrimSpace(input.NodeID),
		Model:           strings.TrimSpace(input.Model),
		ChannelID:       strings.TrimSpace(input.ChannelID),
		UserChannelID:   strings.TrimSpace(input.UserChannelID),
		ChannelName:     strings.TrimSpace(input.ChannelName),
		WorkflowRef:     input.WorkflowRef,
		Credits:         input.Credits,
		Status:          "queued",
		Progress:        0,
		Prompt:          strings.TrimSpace(input.Prompt),
		Endpoint:        strings.TrimSpace(input.Endpoint),
		ContentType:     strings.TrimSpace(input.ContentType),
		RequestBody:     input.RequestBody,
		CreatedAt:       current,
		UpdatedAt:       current,
	}
	saved := task
	var err error
	var workflowJob *model.GenerationJob
	if input.WorkflowRef != "" && input.QueuePayload != nil {
		var ref WorkflowRef
		if err := json.Unmarshal([]byte(input.WorkflowRef), &ref); err != nil { return saved, err }
		job, queueErr := NewGenerationJob("audio", task.ID, task.UserID, input.QueueChannel, task.UserChannelID, *input.QueuePayload, ref.Kind+":"+ref.WorkflowID)
		if queueErr != nil { return saved, queueErr }
		workflowJob = &job
	}
	if input.WorkflowRef != "" {
		err = ConsumeUserCredits(task.UserID, input.BillingName, task.Credits, input.BillingPath, &task, workflowJob)
	} else {
		var job *model.GenerationJob
		if input.QueuePayload != nil {
			queued, queueErr := NewGenerationJob("audio", task.ID, task.UserID, input.QueueChannel, task.UserChannelID, *input.QueuePayload, task.Model)
			if queueErr != nil {
				return saved, queueErr
			}
			job = &queued
		}
		err = repository.InsertGenerationTaskWithJob(task.UserID, &task, job)
	}
	if err == nil {
		if input.WorkflowRef != "" {
			WakeVideoTaskPoller()
		} else {
			WakeGenerationQueue()
		}
	}
	return saved, err
}

func GetUserCanvasAudioTask(userID string, id string) (model.CanvasAudioTask, bool, error) {
	return repository.GetUserCanvasAudioTask(strings.TrimSpace(userID), strings.TrimSpace(id))
}

func SaveCanvasAudioTask(task model.CanvasAudioTask) (model.CanvasAudioTask, error) {
	task.UpdatedAt = now()
	saved, err := repository.UpdateCanvasAudioTask(task)
	return saved, err
}

// 响应只投影播放器和画布所需字段；内部渠道凭据、完整请求体和上游原始诊断不返回。
func CanvasAudioTaskResponse(task model.CanvasAudioTask) map[string]any {
	result := map[string]any{
		"id":           task.ID,
		"object":       "canvas.audio.task",
		"source":       task.Source,
		"source_id":    task.SourceID,
		"node_id":      task.NodeID,
		"model":        task.Model,
		"status":       task.Status,
		"progress":     task.Progress,
		"prompt":       task.Prompt,
		"created_at":   task.CreatedAt,
		"updated_at":   task.UpdatedAt,
		"started_at":   task.StartedAt,
		"completed_at": task.CompletedAt,
		"createdAt":    task.CreatedAt,
		"updatedAt":    task.UpdatedAt,
	}
	if strings.TrimSpace(task.ResponseBody) != "" && strings.HasPrefix(strings.TrimSpace(task.ResponseBody), "{") {
		var upstream struct {
			Provider      string `json:"provider"`
			TaskID        string `json:"task_id"`
			Status        string `json:"status"`
			QueuePosition int    `json:"queue_position"`
		}
		if json.Unmarshal([]byte(task.ResponseBody), &upstream) == nil && upstream.Provider != "" {
			result["provider"] = upstream.Provider
			result["upstream_task_id"] = upstream.TaskID
			result["provider_status"] = upstream.Status
			result["queue_position"] = upstream.QueuePosition
		}
	}
	if task.AudioURL != "" {
		result["url"] = task.AudioURL
		result["audio_url"] = task.AudioURL
		result["storageKey"] = task.StorageKey
		result["mimeType"] = task.MimeType
		result["bytes"] = task.Bytes
		result["mediaDurationMs"] = task.MediaDurationMs
		result["mediaDurationSeconds"] = float64(task.MediaDurationMs) / 1000
	}
	if task.Error != "" || task.ErrorDetail != "" {
		failure := PresentGenerationError(task.Error, task.ErrorDetail)
		result["error"] = map[string]any{"code": failure.Code, "message": failure.Message, "taskId": task.ID}
		result["error_detail"] = failure.Message
	}
	return result
}
