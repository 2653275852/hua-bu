package repository

import (
	"errors"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func ListUsers(q model.Query) ([]model.User, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := db.Model(&model.User{})
	if keyword := strings.TrimSpace(q.Keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where("username LIKE ? OR display_name LIKE ? OR email LIKE ? OR linux_do_id LIKE ?", like, like, like, like)
	}

	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var users []model.User
	err = tx.Order("created_at desc").Offset(q.Offset()).Limit(q.PageSize).Find(&users).Error
	return users, total, err
}

func CountUsers() (int64, error) {
	db, err := DB()
	if err != nil {
		return 0, err
	}
	var total int64
	return total, db.Model(&model.User{}).Count(&total).Error
}

func HasAdmin() (bool, error) {
	db, err := DB()
	if err != nil {
		return false, err
	}
	var total int64
	err = db.Model(&model.User{}).Where("role = ?", model.UserRoleAdmin).Count(&total).Error
	return total > 0, err
}

func GetUserByID(id string) (model.User, bool, error) {
	db, err := DB()
	if err != nil {
		return model.User{}, false, err
	}
	return findUser(db, "id = ?", id)
}

func GetUserByUsername(username string) (model.User, bool, error) {
	db, err := DB()
	if err != nil {
		return model.User{}, false, err
	}
	return findUser(db, "username = ?", username)
}

func SaveUser(user model.User) (model.User, error) {
	db, err := DB()
	if err != nil {
		return user, err
	}
	return user, db.Save(&user).Error
}

var activeGenerationStatuses = []string{"queued", "pending", "claimed", "in_progress", "processing", "running"}

func createGenerationTask(tx *gorm.DB, user model.User, task any) error {
	if err := checkGenerationConcurrency(tx, user, task); err != nil {
		return err
	}
	return tx.Create(task).Error
}

// 只统计尚未终结的同媒体任务；调用方需在同一事务中先锁定用户行以串行化额度检查。
func checkGenerationConcurrency(tx *gorm.DB, user model.User, task any) error {
	limit, kind, taskModel := generationConcurrencyConfig(user, task)
	if limit < 1 {
		limit = 20
	}
	var count int64
	if err := tx.Model(taskModel).Where("user_id = ? AND status IN ?", user.ID, activeGenerationStatuses).Count(&count).Error; err != nil {
		return err
	}
	if count >= int64(limit) {
		return model.GenerationConcurrencyLimitError{Kind: kind, Limit: limit}
	}
	return nil
}

func generationConcurrencyConfig(user model.User, task any) (int, string, any) {
	switch task.(type) {
	case *model.CanvasImageTask, model.CanvasImageTask:
		return user.ImageConcurrencyLimit, "生图", &model.CanvasImageTask{}
	case *model.CanvasAudioTask, model.CanvasAudioTask:
		return user.AudioConcurrencyLimit, "音频", &model.CanvasAudioTask{}
	default:
		return user.VideoConcurrencyLimit, "视频", &model.VideoTask{}
	}
}

func InsertGenerationTask(userID string, task any) error {
	return InsertGenerationTaskWithJob(userID, task, nil)
}

// 锁定用户行后检查并发数，再同事务创建业务任务和可选队列任务，避免超限或留下无对应任务的队列项。
func InsertGenerationTaskWithJob(userID string, task any, job *model.GenerationJob) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		var user model.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&user, "id = ?", userID).Error; err != nil {
			return err
		}
		if err := createGenerationTask(tx, user, task); err != nil {
			return err
		}
		if job != nil {
			return tx.Create(job).Error
		}
		return nil
	})
}

// 有费用时将并发检查、扣点、流水、业务任务和队列任务原子提交；任一创建失败都会回滚余额变化。
func ConsumeUserCredits(id string, credits float64, now string, log model.CreditLog, task any, jobs ...*model.GenerationJob) (model.User, bool, error) {
	db, err := DB()
	if err != nil {
		return model.User{}, false, err
	}
	if credits <= 0 {
		user, ok, err := GetUserByID(id)
		return user, ok, err
	}
	var user model.User
	consumed := false
	err = db.Transaction(func(tx *gorm.DB) error {
		if task != nil {
			var lockedUser model.User
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&lockedUser, "id = ?", id).Error; err != nil {
				return err
			}
			if err := checkGenerationConcurrency(tx, lockedUser, task); err != nil {
				return err
			}
		}
		update := tx.Model(&model.User{}).Where("id = ? AND credits >= CAST(? AS DECIMAL(20,2))", id, credits).Updates(map[string]any{
			"credits":    gorm.Expr("ROUND(credits - CAST(? AS DECIMAL(20,2)), 2)", credits),
			"updated_at": now,
		})
		if update.Error != nil || update.RowsAffected == 0 {
			return update.Error
		}
		current, found, err := findUser(tx, "id = ?", id)
		if err != nil {
			return err
		}
		if !found {
			return gorm.ErrRecordNotFound
		}
		user, consumed = current, true
		log.Balance = user.Credits
		if err := tx.Save(&log).Error; err != nil {
			return err
		}
		if task != nil {
			if err := tx.Create(task).Error; err != nil { return err }
		}
		if len(jobs) > 0 && jobs[0] != nil { return tx.Create(jobs[0]).Error }
		return nil
	})
	return user, consumed, err
}

func RefundUserCredits(id string, credits float64, now string) (model.User, bool, error) {
	db, err := DB()
	if err != nil {
		return model.User{}, false, err
	}
	return refundUserCredits(db, id, credits, now)
}

func refundUserCredits(db *gorm.DB, id string, credits float64, now string) (model.User, bool, error) {
	if credits <= 0 {
		return findUser(db, "id = ?", id)
	}
	tx := db.Model(&model.User{}).Where("id = ?", id).Updates(map[string]any{
		"credits":    gorm.Expr("ROUND(credits + CAST(? AS DECIMAL(20,2)), 2)", credits),
		"updated_at": now,
	})
	if tx.Error != nil {
		return model.User{}, false, tx.Error
	}
	user, ok, err := findUser(db, "id = ?", id)
	return user, ok && tx.RowsAffected > 0, err
}

func SaveCreditLog(log model.CreditLog) (model.CreditLog, error) {
	db, err := DB()
	if err != nil {
		return log, err
	}
	return log, db.Save(&log).Error
}

func ListCreditLogs(q model.Query) ([]model.CreditLog, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := db.Model(&model.CreditLog{}).Joins("LEFT JOIN users ON users.id = credit_logs.user_id")
	if keyword := strings.TrimSpace(q.Keyword); keyword != "" {
		like := "%" + keyword + "%"
		tx = tx.Where("user_id LIKE ? OR type LIKE ? OR remark LIKE ? OR related_id LIKE ? OR users.username LIKE ? OR users.display_name LIKE ?", like, like, like, like, like, like)
	}
	if q.Date != "" {
		tx = tx.Where("SUBSTR(credit_logs.created_at, 1, 10) = ?", q.Date)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var logs []model.CreditLog
	err = tx.Select("credit_logs.*, COALESCE(NULLIF(users.display_name, ''), users.username) AS user_display_name").Order("credit_logs.created_at desc").Offset(q.Offset()).Limit(q.PageSize).Find(&logs).Error
	return logs, total, err
}

func ListUserCreditLogs(userID string, q model.Query) ([]model.CreditLog, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	tx := db.Model(&model.CreditLog{}).Where("user_id = ?", strings.TrimSpace(userID))
	if q.Date != "" {
		tx = tx.Where("SUBSTR(created_at, 1, 10) = ?", q.Date)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var logs []model.CreditLog
	err = tx.Order("created_at desc").Offset(q.Offset()).Limit(q.PageSize).Find(&logs).Error
	return logs, total, err
}

func DeleteCreditLog(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.CreditLog{}, "id = ?", id).Error
}

func DeleteUser(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.User{}, "id = ?", id).Error
}

func GetUserByLinuxDoID(id string) (model.User, bool, error) {
	db, err := DB()
	if err != nil {
		return model.User{}, false, err
	}
	return findUser(db, "linux_do_id = ?", id)
}

// findUser 查询单个用户，并将未命中转换为 ok=false。
func findUser(db *gorm.DB, query string, args ...any) (model.User, bool, error) {
	user := model.User{}
	err := db.Where(query, args...).First(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.User{}, false, nil
	}
	return user, err == nil, err
}
