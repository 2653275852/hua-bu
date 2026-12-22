package repository

import (
	"errors"
	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
)

type CanvasWriteError struct{ Code, Message string }

func (e CanvasWriteError) Error() string       { return e.Message }
func (e CanvasWriteError) SafeMessage() string { return e.Message }

var ErrSessionReplaced = CanvasWriteError{"SESSION_REPLACED", "此账号已在其他位置登录，当前页面已停止同步；本机未保存内容已保留"}
var ErrEditorLeaseLost = CanvasWriteError{"CANVAS_EDITOR_LOCKED", "此画布已由其他页面编辑，当前为只读；本机未保存内容已保留"}

func RotateLoginSession(userID, sessionID string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.UserLoginSession{UserID: userID}).Error; err != nil {
			return err
		}
		var row model.UserLoginSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&row, "user_id = ?", userID).Error; err != nil {
			return err
		}
		return tx.Model(&row).Updates(map[string]any{"session_id": sessionID, "updated_at": time.Now().UTC().Format(time.RFC3339Nano)}).Error
	})
}

func LoginSessionValid(userID, sessionID string) bool {
	db, err := DB()
	if err != nil {
		return false
	}
	var row model.UserLoginSession
	err = db.First(&row, "user_id = ?", userID).Error
	// 部署升级不立即作废已有 JWT；只有发生下一次显式登录后才开始校验对应会话号。
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return true
	}
	return err == nil && row.SessionID == sessionID
}

func lockLoginSession(tx *gorm.DB, userID, sessionID string) error {
	if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.UserLoginSession{UserID: userID, SessionID: sessionID}).Error; err != nil {
		return err
	}
	var row model.UserLoginSession
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&row, "user_id = ?", userID).Error; err != nil {
		return err
	}
	if row.SessionID != sessionID {
		return ErrSessionReplaced
	}
	return nil
}

type CanvasWriteGuard struct {
	SessionID, EditorID, OperationID string
	Generation                       uint64
	Automatic                        bool
	ArchiveStorageVersion            int
}

func UpdateCanvasEditLease(userID, projectID, sessionID, editorID, action string, generation uint64) (model.CanvasEditLease, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasEditLease{}, err
	}
	var lease model.CanvasEditLease
	err = db.Transaction(func(tx *gorm.DB) error {
		if err := lockLoginSession(tx, userID, sessionID); err != nil {
			return err
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&model.CanvasEditLease{UserID: userID, ProjectID: projectID}).Error; err != nil {
			return err
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&lease, "user_id = ? AND project_id = ?", userID, projectID).Error; err != nil {
			return err
		}
		now := time.Now().UnixMilli()
		owned := lease.EditorID == editorID && lease.SessionID == sessionID
		switch action {
		case "renew", "release":
			// 心跳延迟时允许原编辑页续租同一代次；若过期后已有其他页面接管，则旧代次不能复活。
			if !owned || lease.Generation != generation {
				return ErrEditorLeaseLost
			}
		case "claim", "takeover":
			if action == "claim" && lease.ExpiresAt > now && lease.SessionID == sessionID && !owned {
				return ErrEditorLeaseLost
			}
		default:
			return errors.New("编辑租约操作无效")
		}
		if !owned || (lease.ExpiresAt <= now && action != "renew") || action == "takeover" {
			lease.Generation++
		}
		lease.EditorID, lease.SessionID, lease.ExpiresAt = editorID, sessionID, now+180000
		if action == "release" {
			lease.ExpiresAt = 0
		}
		return tx.Save(&lease).Error
	})
	return lease, err
}

// 编辑保护关闭时仍校验登录会话；仅跳过按项目/编辑页代次的额外写入校验。
func validateCanvasWriteGuard(tx *gorm.DB, userID, projectID string, g CanvasWriteGuard) error {
	if err := lockLoginSession(tx, userID, g.SessionID); err != nil {
		return err
	}
	if !config.Cfg.CanvasEditProtection {
		return nil
	}
	var lease model.CanvasEditLease
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&lease, "user_id = ? AND project_id = ?", userID, projectID).Error; err != nil {
		return ErrEditorLeaseLost
	}
	if lease.SessionID != g.SessionID || lease.EditorID != g.EditorID || lease.Generation != g.Generation || lease.ExpiresAt <= time.Now().UnixMilli() {
		return ErrEditorLeaseLost
	}
	return nil
}
