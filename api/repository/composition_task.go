package repository

import (
	"errors"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func CreateCompositionTask(task model.CompositionTask) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Create(&task).Error
}

func GetCompositionTask(userID, id string) (model.CompositionTask, error) {
	db, err := DB()
	if err != nil {
		return model.CompositionTask{}, err
	}
	var task model.CompositionTask
	err = db.Where("user_id = ? AND id = ?", userID, id).First(&task).Error
	return task, err
}

// 同一用户、来源和合成节点只复用 queued/processing 任务，避免重复提交同一成片。
func ActiveCompositionTask(userID, sourceID, nodeID string) (model.CompositionTask, error) {
	db, err := DB()
	if err != nil {
		return model.CompositionTask{}, err
	}
	var task model.CompositionTask
	err = db.Where("user_id = ? AND source_id = ? AND node_id = ? AND status IN ?", userID, sourceID, nodeID, []string{"queued", "processing"}).First(&task).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return task, nil
	}
	return task, err
}

// 只允许更新仍在排队或执行中的任务，避免取消/终态任务被迟到的 worker 改写。
func UpdateCompositionTask(userID, id string, updates map[string]any) (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	updates["updated_at"] = time.Now().UTC().Format(time.RFC3339Nano)
	r := db.Model(&model.CompositionTask{}).Where("user_id = ? AND id = ? AND status IN ?", userID, id, []string{"queued", "processing"}).Updates(updates)
	return r.RowsAffected > 0, r.Error
}

func NextCompositionTask() (model.CompositionTask, error) {
	db, err := DB()
	if err != nil {
		return model.CompositionTask{}, err
	}
	var task model.CompositionTask
	err = db.Where("status = ?", "queued").Order("created_at ASC").First(&task).Error
	return task, err
}

// 合成任务不支持跨进程恢复；服务启动时将遗留的 processing 任务显式失败，避免永久卡住。
func InterruptCompositionTasks() error {
	db, err := DB()
	if err != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	return db.Model(&model.CompositionTask{}).Where("status = ?", "processing").Updates(map[string]any{"status": "failed", "error": "服务重启中断了合成，请重试", "updated_at": now, "completed_at": now}).Error
}
