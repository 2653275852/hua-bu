// 文件职责：创建、查询、列表和删除画布图片任务，统一处理工作流/普通队列、额度扣除及结果归档响应。
package service

import (
	"encoding/json"
	"strings"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type CanvasImageTaskCreateInput struct {
	UserID          string
	UserDisplayName string
	Source          string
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
	GenerationType  string
	Endpoint        string
	ContentType     string
	RequestBody     string
	QueueChannel    model.ModelChannel
	QueuePayload    *model.GenerationPayload
}

// 按客户端任务 ID 创建可恢复任务；账务/工作流任务与队列记录在同一数据路径中提交。
func CreateCanvasImageTask(input CanvasImageTaskCreateInput) (model.CanvasImageTask, error) {
	current := now()
	task := model.CanvasImageTask{
		ID:              firstVideoTaskValue(input.ClientTaskID, "canvas_image_task_"+uuid.NewString()),
		UserID:          strings.TrimSpace(input.UserID),
		UserDisplayName: strings.TrimSpace(input.UserDisplayName),
		Source:          normalizeCanvasImageTaskSource(input.Source),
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
		GenerationType:  strings.TrimSpace(input.GenerationType),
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
		job, queueErr := NewGenerationJob("image", task.ID, task.UserID, input.QueueChannel, task.UserChannelID, *input.QueuePayload, ref.Kind+":"+ref.WorkflowID)
		if queueErr != nil { return saved, queueErr }
		workflowJob = &job
	}
	if input.WorkflowRef != "" {
		err = ConsumeUserCredits(task.UserID, input.BillingName, task.Credits, input.BillingPath, &task, workflowJob)
	} else {
		var job *model.GenerationJob
		if input.QueuePayload != nil {
			queued, queueErr := NewGenerationJob("image", task.ID, task.UserID, input.QueueChannel, task.UserChannelID, *input.QueuePayload, task.Model)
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

func GetUserCanvasImageTask(userID string, id string) (model.CanvasImageTask, bool, error) {
	return repository.GetUserCanvasImageTask(strings.TrimSpace(userID), strings.TrimSpace(id))
}

func ListUserCanvasImageTasks(userID string, sources []string, limit int) ([]map[string]any, error) {
	tasks, err := repository.ListUserCanvasImageTasks(strings.TrimSpace(userID), normalizeCanvasImageTaskSources(sources), limit)
	if err != nil {
		return nil, err
	}
	result := make([]map[string]any, 0, len(tasks))
	for _, task := range tasks {
		result = append(result, CanvasImageTaskResponse(task))
	}
	return result, nil
}

func BatchUserCanvasImageTasks(userID string, ids []string) ([]map[string]any, error) {
	tasks, err := repository.BatchUserCanvasImageTasks(strings.TrimSpace(userID), ids)
	if err != nil {
		return nil, err
	}
	result := make([]map[string]any, 0, len(tasks))
	for _, task := range tasks {
		result = append(result, CanvasImageTaskResponse(task))
	}
	return result, nil
}

func DeleteUserCanvasImageTask(userID string, id string) error {
	return repository.DeleteUserCanvasImageTask(strings.TrimSpace(userID), strings.TrimSpace(id))
}

func SaveCanvasImageTask(task model.CanvasImageTask) (model.CanvasImageTask, error) {
	task.UpdatedAt = now()
	saved, err := repository.UpdateCanvasImageTask(task)
	return saved, err
}

// 响应返回可播放的归档地址与尺寸；历史任务尚无 storageKey 时尝试按当前用户的来源索引恢复旧媒体引用。
func CanvasImageTaskResponse(task model.CanvasImageTask) map[string]any {
	result := map[string]any{
		"id":             task.ID,
		"object":         "canvas.image.task",
		"source":         task.Source,
		"source_id":      task.SourceID,
		"node_id":        task.NodeID,
		"model":          task.Model,
		"status":         task.Status,
		"progress":       task.Progress,
		"prompt":         task.Prompt,
		"generationType": task.GenerationType,
		"created_at":     task.CreatedAt,
		"updated_at":     task.UpdatedAt,
		"started_at":     task.StartedAt,
		"completed_at":   task.CompletedAt,
		"createdAt":      task.CreatedAt,
		"updatedAt":      task.UpdatedAt,
	}
	if task.ImageURL != "" {
		result["url"] = task.ImageURL
		result["image_url"] = task.ImageURL
		if len(task.ImageURLs) > 0 {
			result["image_urls"] = task.ImageURLs
		}
		result["storageKey"] = task.StorageKey
		result["width"] = task.Width
		result["height"] = task.Height
		result["mimeType"] = task.MimeType
		result["bytes"] = task.Bytes
		if strings.HasPrefix(task.StorageKey, "server:") {
			var stored struct {
				ImageStorage []map[string]any `json:"imageStorage"`
			}
			if json.Unmarshal([]byte(task.ResponseBody), &stored) == nil && len(stored.ImageStorage) > 0 {
				result["imageStorage"] = stored.ImageStorage
			}
		}
	}
	if task.WorkflowRef != "" {
		result["workflowRef"] = task.WorkflowRef
	}
	if task.Error != "" || task.ErrorDetail != "" {
		failure := PresentGenerationError(task.Error, task.ErrorDetail)
		result["error"] = map[string]any{"code": failure.Code, "message": failure.Message, "taskId": task.ID}
		result["error_detail"] = failure.Message
	}
	if task.ImageURL != "" && task.StorageKey == "" {
		raw, _ := json.Marshal(result)
		if canonical, err := RewriteStoredMediaJSON(task.UserID, raw); err == nil {
			_ = json.Unmarshal(canonical, &result)
		}
	}
	return result
}

func normalizeCanvasImageTaskSource(source string) string {
	switch strings.ToLower(strings.TrimSpace(source)) {
	case "image-workbench":
		return "image-workbench"
	case "workflow":
		return "workflow"
	case "canvas", "":
		return "canvas"
	default:
		return "canvas"
	}
}

func normalizeCanvasImageTaskSources(sources []string) []string {
	result := make([]string, 0, len(sources))
	seen := map[string]bool{}
	for _, source := range sources {
		normalized := normalizeCanvasImageTaskSource(source)
		if normalized != "" && !seen[normalized] {
			result = append(result, normalized)
			seen[normalized] = true
		}
	}
	return result
}
