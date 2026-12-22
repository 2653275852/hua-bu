package repository

import (
	"errors"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func InsertWorkflowTask(task any) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Create(task).Error
}

// 根据 workflow 任务前缀选对应业务表读取 owner，后续查询和状态修改均以该用户为范围。
func WorkflowTaskOwner(taskID string) (string, error) {
	db, err := DB()
	if err != nil {
		return "", err
	}
	table := ""
	switch {
	case strings.HasPrefix(taskID, "wf-image-"):
		table = "canvas_image_tasks"
	case strings.HasPrefix(taskID, "wf-video-"):
		table = "video_tasks"
	case strings.HasPrefix(taskID, "wf-audio-"):
		table = "canvas_audio_tasks"
	default:
		return "", errors.New("工作流任务 ID 无效")
	}
	var row struct{ UserID string }
	err = db.Table(table).Select("user_id").Where("id = ?", taskID).Take(&row).Error
	return row.UserID, err
}

type RunningHubWorkflowTask struct {
	ID             string
	UserID         string
	WorkflowRef    string
	UpstreamTaskID string
	StartedAt      string
	CreatedAt      string
}

// 图片/音频把 RunningHub 上游 ID 放在响应快照，视频有专用列；统一查询并用 createdAt+ID 游标稳定分页。
func ListDueRunningHubWorkflowTasks(afterCreatedAt, afterID string, limit int) ([]RunningHubWorkflowTask, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 100
	}
	var tasks []RunningHubWorkflowTask
	err = db.Raw(`
		SELECT id, user_id, workflow_ref, upstream_task_id, created_at, started_at
		FROM (
			SELECT id, user_id, workflow_ref, response_body AS upstream_task_id, created_at, started_at
			FROM canvas_image_tasks
			WHERE status = 'running' AND workflow_ref <> '' AND response_body LIKE '%"upstreamTaskId":%'
			UNION ALL
			SELECT id, user_id, workflow_ref, upstream_task_id, created_at, started_at
			FROM video_tasks
			WHERE status = 'running' AND workflow_ref <> '' AND upstream_task_id <> ''
			UNION ALL
			SELECT id, user_id, workflow_ref, response_body AS upstream_task_id, created_at, started_at
			FROM canvas_audio_tasks
			WHERE status = 'running' AND workflow_ref <> '' AND response_body LIKE '%"upstreamTaskId":%'
		) AS workflow_tasks
		WHERE (? = '' OR created_at > ? OR (created_at = ? AND id > ?))
		ORDER BY created_at ASC, id ASC
		LIMIT ?`, afterCreatedAt, afterCreatedAt, afterCreatedAt, afterID, limit).Scan(&tasks).Error
	return tasks, err
}

// 锁定业务任务后原子写入终态和归档媒体信息；重复回调或用户已取消时不覆盖，也不重复退款。
func CompleteWorkflowTask(taskID, status string, urls []string, failure string, newRefundLog func(string) model.CreditLog, stored ...model.StorageObject) (bool, float64, string, string, error) {
	db, err := DB()
	if err != nil {
		return false, 0, "", "", err
	}
	changed := false
	credits := 0.0
	workflowRef := ""
	userID := ""
	err = db.Transaction(func(tx *gorm.DB) error {
		current := userConfigTimestamp()
		switch {
		case strings.HasPrefix(taskID, "wf-image-"):
			var task model.CanvasImageTask
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&task, "id = ?", taskID).Error; err != nil {
				return err
			}
			if (task.Status == "completed" && task.StorageKey != "") || task.Status == "failed" || task.Status == "cancelled" {
				return nil
			}
			task.Status, task.Error, task.UpdatedAt, task.CompletedAt = status, failure, current, current
			if status == "failed" {
				task.ImageURL, task.ImageURLs, task.StorageKey = "", nil, ""
			}
			if status == "completed" {
				task.Progress = 100
				task.ImageURLs = urls
				if len(stored) > 0 {
					task.StorageKey = "server:" + stored[0].ID
					task.Bytes = stored[0].Bytes
					task.MimeType = stored[0].MimeType
					task.Width = stored[0].Width
					task.Height = stored[0].Height
				}
				if len(urls) > 0 {
					task.ImageURL = urls[0]
				}
			}
			update := tx.Model(&task).Where("status <> ?", "cancelled").Select("*").Updates(&task)
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected == 0 {
				return nil
			}
			credits, workflowRef, userID, changed = task.Credits, task.WorkflowRef, task.UserID, true
		case strings.HasPrefix(taskID, "wf-video-"):
			var task model.VideoTask
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&task, "id = ?", taskID).Error; err != nil {
				return err
			}
			if (task.Status == "completed" && task.StorageKey != "") || task.Status == "failed" || task.Status == "cancelled" {
				return nil
			}
			task.Status, task.Error, task.UpdatedAt, task.CompletedAt = status, failure, current, current
			if status == "failed" {
				task.VideoURL, task.StorageKey = "", ""
			}
			if status == "completed" {
				task.Progress = 100
				if len(urls) > 0 {
					task.VideoURL = urls[0]
				}
				if len(stored) > 0 {
					task.StorageKey = "server:" + stored[0].ID
					task.Bytes = stored[0].Bytes
					task.MimeType = stored[0].MimeType
					task.MediaDurationMs = stored[0].MediaDurationMs
				}
			}
			update := tx.Model(&task).Where("status <> ?", "cancelled").Select("*").Updates(&task)
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected == 0 {
				return nil
			}
			credits, workflowRef, userID, changed = task.Credits, task.WorkflowRef, task.UserID, true
		case strings.HasPrefix(taskID, "wf-audio-"):
			var task model.CanvasAudioTask
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&task, "id = ?", taskID).Error; err != nil {
				return err
			}
			if (task.Status == "completed" && task.StorageKey != "") || task.Status == "failed" || task.Status == "cancelled" {
				return nil
			}
			task.Status, task.Error, task.UpdatedAt, task.CompletedAt = status, failure, current, current
			if status == "failed" {
				task.AudioURL, task.StorageKey = "", ""
			}
			if status == "completed" {
				task.Progress = 100
				if len(urls) > 0 {
					task.AudioURL = urls[0]
				}
				if len(stored) > 0 {
					task.StorageKey = "server:" + stored[0].ID
					task.Bytes = stored[0].Bytes
					task.MimeType = stored[0].MimeType
					task.MediaDurationMs = stored[0].MediaDurationMs
				}
			}
			update := tx.Model(&task).Where("status <> ?", "cancelled").Select("*").Updates(&task)
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected == 0 {
				return nil
			}
			credits, workflowRef, userID, changed = task.Credits, task.WorkflowRef, task.UserID, true
		default:
			return errors.New("工作流任务 ID 无效")
		}
		if status != "failed" || credits <= 0 {
			return nil
		}
		if newRefundLog == nil {
			return errors.New("工作流退款信息缺失")
		}
		refundLog := newRefundLog(workflowRef)
		if refundLog.CreatedAt == "" {
			return errors.New("工作流退款时间缺失")
		}
		user, ok, err := refundUserCredits(tx, userID, credits, refundLog.CreatedAt)
		if err != nil {
			return err
		}
		if !ok {
			return errors.New("用户不存在")
		}
		refundLog.UserID = userID
		refundLog.Type = model.CreditLogTypeAIRefund
		refundLog.Amount = credits
		refundLog.Balance = user.Credits
		return tx.Save(&refundLog).Error
	})
	return changed, credits, workflowRef, userID, err
}
