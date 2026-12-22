package repository

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"strings"
)

// 通过全局锁单次协调队列领取，并按渠道与模型并发上限为 worker 分配可运行任务。
func ClaimGenerationJobs(workerID, current, leaseUntil string, limit int) ([]model.GenerationJob, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit < 1 {
		limit = 16
	}
	claimed := make([]model.GenerationJob, 0, limit)
	err = db.Transaction(func(tx *gorm.DB) error {
		var lock model.GenerationQueueLock
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&lock, "id = ?", "global").Error; err != nil {
			return err
		}
		if err := reconcileGenerationJobs(tx, current); err != nil {
			return err
		}
		if err := tx.Model(&model.GenerationJob{}).Where("status = ? AND lease_until <> ? AND lease_until <= ?", "running", "", current).Updates(map[string]any{"status": "queued", "worker_id": "", "lease_until": "", "available_at": current, "updated_at": current}).Error; err != nil {
			return err
		}
		var setting model.Setting
		if err := tx.Where(map[string]any{"key": model.SettingKeyPrivate}).Limit(1).Find(&setting).Error; err != nil {
			return err
		}
		var private model.PrivateSetting
		if len(setting.Value) > 0 {
			if err := json.Unmarshal(setting.Value, &private); err != nil {
				return err
			}
		}
		channels := map[string]model.ModelChannel{}
		for _, channel := range private.Channels {
			channels["system:"+channel.ID] = channel
		}
		activeChannels, activeModels := map[string]int{}, map[string]int{}
		var rows []struct {
			ChannelKey string
			ModelID    string
			Count      int
		}
		if err := tx.Model(&model.GenerationJob{}).Select("channel_key, model_id, COUNT(*) AS count").
			Where("status = ? OR (status = ? AND lease_until > ?)", "waiting", "running", current).
			Group("channel_key, model_id").Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			activeChannels[row.ChannelKey] += row.Count
			activeModels[generationModelKey(row.ChannelKey, row.ModelID)] += row.Count
		}
		// 即使前一页都被并发上限挡住，也继续扫描后续模型，避免队列头部渠道饱和导致其他任务饥饿。
		for offset := 0; len(claimed) < limit; offset += 500 {
			var candidates []model.GenerationJob
			if err := tx.Where("status = ? AND available_at <= ?", "queued", current).
				Order("created_at ASC, id ASC").Offset(offset).Limit(500).Find(&candidates).Error; err != nil {
				return err
			}
			for _, job := range candidates {
				channelLimit, modelLimit := job.ChannelConcurrency, job.ModelConcurrency
				if strings.HasPrefix(job.ChannelKey, "system:") {
					channel, exists := channels[job.ChannelKey]
					if !exists || !channel.Enabled {
						continue
					}
					channelLimit, modelLimit = channel.Concurrency, channel.ModelConcurrency[job.ModelID]
				}
				if channelLimit < 1 {
					channelLimit = 2
				}
				if !generationSlotAvailable(job, channelLimit, modelLimit, activeChannels, activeModels) {
					continue
				}
				update := tx.Model(&model.GenerationJob{}).Where("id = ? AND status = ?", job.ID, "queued").
					Updates(map[string]any{"status": "running", "worker_id": workerID, "lease_until": leaseUntil,
						"started_at": gorm.Expr("CASE WHEN started_at = '' THEN ? ELSE started_at END", current), "updated_at": current})
				if update.Error != nil {
					return update.Error
				}
				if update.RowsAffected == 0 {
					continue
				}
				job.Status, job.WorkerID, job.LeaseUntil = "running", workerID, leaseUntil
				claimed = append(claimed, job)
				activeChannels[job.ChannelKey]++
				activeModels[generationModelKey(job.ChannelKey, job.ModelID)]++
				if len(claimed) >= limit {
					break
				}
			}
			if len(candidates) < 500 {
				break
			}
			// 已领取的行不再属于 queued 查询，回退偏移量以免跳过同页剩余候选。
			offset -= countClaimedFromPage(candidates, claimed)
		}
		return nil
	})
	return claimed, err
}

func RenewGenerationJobLease(id, workerID, leaseUntil, current string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	result := db.Model(&model.GenerationJob{}).Where("id = ? AND worker_id = ? AND status = ?", id, workerID, "running").Updates(map[string]any{"lease_until": leaseUntil, "updated_at": current})
	return result.RowsAffected > 0, result.Error
}

func FinishGenerationJob(id, workerID, status, current, lastError string, attempts int, availableAt string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	updates := map[string]any{"status": status, "worker_id": "", "lease_until": "", "last_error": lastError, "attempts": attempts, "updated_at": current}
	if status == "queued" {
		updates["available_at"] = availableAt
	} else if status != "waiting" {
		updates["completed_at"] = current
	}
	return db.Model(&model.GenerationJob{}).Where("id = ? AND worker_id = ?", id, workerID).Updates(updates).Error
}

func RequeueGenerationTask(kind, taskID, current, lastError string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	modelValue := any(&model.CanvasImageTask{})
	if kind == "audio" {
		modelValue = &model.CanvasAudioTask{}
	} else if kind == "video" {
		modelValue = &model.VideoTask{}
	}
	return db.Model(modelValue).Where("id = ? AND status <> ?", taskID, "cancelled").Updates(map[string]any{"status": "queued", "progress": 0, "error": "", "error_detail": lastError, "started_at": "", "updated_at": current}).Error
}

// 并发槽按真实模型 ID 或 kind:workflowId 计数，不使用可能重复或可变的展示名称。
func generationModelKey(channel, modelID string) string { return channel + "\x00" + modelID }

func generationSlotAvailable(job model.GenerationJob, channelLimit, modelLimit int, channels, models map[string]int) bool {
	return channels[job.ChannelKey] < channelLimit &&
		(modelLimit <= 0 || models[generationModelKey(job.ChannelKey, job.ModelID)] < modelLimit)
}

func countClaimedFromPage(page, claimed []model.GenerationJob) int {
	ids := map[string]bool{}
	for _, job := range page {
		ids[job.ID] = true
	}
	count := 0
	for _, job := range claimed {
		if ids[job.ID] {
			count++
		}
	}
	return count
}

// 上游异步任务在业务任务终态前持续占用并发槽；恢复时若已存在上游 ID，只恢复等待状态，绝不重复提交。
func reconcileGenerationJobs(tx *gorm.DB, current string) error {
	for kind, table := range map[string]string{"image": "canvas_image_tasks", "audio": "canvas_audio_tasks", "video": "video_tasks"} {
		var rows []struct {
			ID        string
			Status    string
			Submitted bool
		}
		submitted := "(t.response_body LIKE '%upstreamTaskId%' OR EXISTS (SELECT 1 FROM comfy_bridge_requests b WHERE b.task_id = j.task_id))"
		if kind == "video" {
			submitted = "(t.upstream_task_id <> '' OR t.upstream_video_id <> '' OR EXISTS (SELECT 1 FROM comfy_bridge_requests b WHERE b.task_id = j.task_id))"
		}
		query := "SELECT j.id, t.status, " + submitted + " AS submitted FROM generation_jobs j JOIN " + table + " t ON t.id = j.task_id WHERE j.kind = ? AND (j.status = 'waiting' OR (j.status = 'running' AND j.lease_until <> '' AND j.lease_until <= ?))"
		if err := tx.Raw(query, kind, current).Scan(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			status := strings.ToLower(row.Status)
			switch status {
			case "completed", "succeeded", "success":
				status = "completed"
			case "failed", "error":
				status = "failed"
			case "cancelled", "canceled":
				status = "cancelled"
			default:
				if !row.Submitted {
					continue
				}
				status = "waiting"
			}
			updates := map[string]any{"status": status, "worker_id": "", "lease_until": "", "updated_at": current}
			if status != "waiting" {
				updates["completed_at"] = current
			}
			if err := tx.Model(&model.GenerationJob{}).Where("id = ?", row.ID).Updates(updates).Error; err != nil {
				return err
			}
		}
		// 已取消但仍留在 queued 的业务任务必须先同步取消队列项，阻止后续 worker 发送上游。
		cancelled := tx.Table(table).Select("id").Where("status IN ?", []string{"cancelled", "canceled"})
		if err := tx.Model(&model.GenerationJob{}).Where("kind = ? AND status = ? AND task_id IN (?)", kind, "queued", cancelled).
			Updates(map[string]any{"status": "cancelled", "completed_at": current, "updated_at": current}).Error; err != nil {
			return err
		}
	}
	return nil
}

// 返回任务状态和同渠道/模型的等待数；Bridge 检查点标记 queued 时仍算等待，只有真正开始运行才退出等待计数。
func GenerationTaskQueueState(taskID string) (string, *int, error) {
	db, err := DB()
	if err != nil {
		return "", nil, err
	}
	var jobs []model.GenerationJob
	if err := db.Select("status", "channel_key", "model_id").Where("task_id = ?", taskID).Limit(1).Find(&jobs).Error; err != nil {
		return "", nil, err
	}
	if len(jobs) == 0 {
		return "", nil, nil
	}
	job := jobs[0]
	var rows []struct {
		ID             string
		Status         string
		BridgeStatus   string
		CheckpointJSON string
	}
	err = db.Table("generation_jobs AS j").
		Select("j.id, j.status, b.status AS bridge_status, b.checkpoint_json").
		Joins("LEFT JOIN comfy_bridge_requests b ON b.task_id = j.task_id").
		Where("j.channel_key = ? AND j.model_id = ? AND j.status IN ?", job.ChannelKey, job.ModelID, []string{"queued", "running", "waiting"}).Scan(&rows).Error
	waiting := map[string]bool{}
	for _, row := range rows {
		var checkpoint struct{ State string }
		_ = json.Unmarshal([]byte(row.CheckpointJSON), &checkpoint)
		if row.Status == "queued" || row.BridgeStatus == "pending" || (row.BridgeStatus == "claimed" && checkpoint.State == "queued") {
			waiting[row.ID] = true
		}
	}
	n := len(waiting)
	return job.Status, &n, err
}

func MarkGenerationTaskStarted(kind, taskID, current string) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	table := map[string]string{"image": "canvas_image_tasks", "video": "video_tasks", "audio": "canvas_audio_tasks"}[kind]
	result := db.Table(table).Where("id = ? AND status = ?", taskID, "queued").
		Updates(map[string]any{"started_at": current, "updated_at": current})
	return result.RowsAffected > 0, result.Error
}
