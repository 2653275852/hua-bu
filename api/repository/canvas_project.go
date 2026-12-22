package repository

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/tigerowo/infinite-canvas/config"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type canvasProjectConflictError struct{}

// CanvasProjectSummary is the small projection used by the canvas library page.
// It avoids loading each longtext project_data blob into the HTTP response.
type CanvasProjectSummary struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	CreatedAt       string `json:"createdAt"`
	UpdatedAt       string `json:"updatedAt"`
	Revision        uint64 `json:"serverRevision"`
	NodeCount       int    `json:"nodeCount"`
	ConnectionCount int    `json:"connectionCount"`
}

func (canvasProjectConflictError) Error() string {
	return "服务器画布版本已变化，本次未覆盖；本机草稿已保留，请比较服务器版本或另存为新画布"
}
func (e canvasProjectConflictError) SafeMessage() string { return e.Error() }

var ErrCanvasProjectConflict error = canvasProjectConflictError{}

func CheckCanvasProjectRevision(project model.CanvasProject) error {
	db, err := DB()
	if err != nil {
		return err
	}
	var current model.CanvasProject
	err = db.First(&current, "user_id = ? AND id = ?", project.UserID, project.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if current.DeletedAt != "" || (config.Cfg.CanvasEditProtection && (!project.HasRevision || project.Revision != current.Revision)) {
		return ErrCanvasProjectConflict
	}
	return nil
}

func ListUserCanvasProjects(userID string) ([]model.CanvasProject, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}

	var projects []model.CanvasProject
	err = db.Where(
		"user_id = ? AND deleted_at = ''",
		strings.TrimSpace(userID),
	).Order("updated_at DESC").Find(&projects).Error
	return projects, err
}

func ListUserCanvasProjectSummaries(userID string) ([]CanvasProjectSummary, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	userID = strings.TrimSpace(userID)
	var summaries []CanvasProjectSummary
	if strings.EqualFold(strings.TrimSpace(config.Cfg.StorageDriver), "mysql") {
		err = db.Raw(`SELECT id, created_at, updated_at, revision,
            COALESCE(JSON_UNQUOTE(JSON_EXTRACT(project_data, '$.title')), '') AS title,
            COALESCE(JSON_LENGTH(JSON_EXTRACT(project_data, '$.nodes')), 0) AS node_count,
            COALESCE(JSON_LENGTH(JSON_EXTRACT(project_data, '$.connections')), 0) AS connection_count
            FROM canvas_projects WHERE user_id = ? AND deleted_at = '' ORDER BY updated_at DESC`, userID).Scan(&summaries).Error
	} else if strings.EqualFold(strings.TrimSpace(config.Cfg.StorageDriver), "sqlite") {
		err = db.Raw(`SELECT id, created_at, updated_at, revision,
            COALESCE(json_extract(project_data, '$.title'), '') AS title,
            COALESCE(json_array_length(json_extract(project_data, '$.nodes')), 0) AS node_count,
            COALESCE(json_array_length(json_extract(project_data, '$.connections')), 0) AS connection_count
            FROM canvas_projects WHERE user_id = ? AND deleted_at = '' ORDER BY updated_at DESC`, userID).Scan(&summaries).Error
	} else {
		projects, listErr := ListUserCanvasProjects(userID)
		if listErr != nil {
			return nil, listErr
		}
		for _, project := range projects {
			var data struct {
				Title       string            `json:"title"`
				Nodes       []json.RawMessage `json:"nodes"`
				Connections []json.RawMessage `json:"connections"`
			}
			if json.Unmarshal([]byte(project.ProjectData), &data) != nil {
				continue
			}
			summaries = append(summaries, CanvasProjectSummary{ID: project.ID, Title: data.Title, CreatedAt: project.CreatedAt, UpdatedAt: project.UpdatedAt, Revision: project.Revision, NodeCount: len(data.Nodes), ConnectionCount: len(data.Connections)})
		}
	}
	return summaries, err
}

func GetUserCanvasProject(userID, projectID string) (model.CanvasProject, error) {
	db, err := DB()
	if err != nil {
		return model.CanvasProject{}, err
	}
	var project model.CanvasProject
	err = db.Where("user_id = ? AND id = ? AND deleted_at = ''", strings.TrimSpace(userID), strings.TrimSpace(projectID)).First(&project).Error
	return project, err
}

// 在一个事务内校验写入者和服务端 revision；OperationID+内容哈希支持幂等重试，旧版本写入返回冲突。
func SaveUserCanvasProject(
	project model.CanvasProject,
	guards ...CanvasWriteGuard,
) (model.CanvasProject, error) {
	db, err := DB()
	if err != nil {
		return project, err
	}

	project.UserID = strings.TrimSpace(project.UserID)
	project.ID = strings.TrimSpace(project.ID)

	err = db.Transaction(func(tx *gorm.DB) error {
		var guard *CanvasWriteGuard
		if len(guards) > 0 {
			guard = &guards[0]
			if err := validateCanvasWriteGuard(tx, project.UserID, project.ID, *guard); err != nil {
				return err
			}
		}
		var current model.CanvasProject
		readErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, "user_id = ? AND id = ?", project.UserID, project.ID).Error
		exists := !errors.Is(readErr, gorm.ErrRecordNotFound)
		if exists && readErr != nil {
			return readErr
		}
		if guard != nil {
			project.LastSaveID = guard.OperationID
			project.LastSaveHash = fmt.Sprintf("%x", sha256.Sum256([]byte(project.ProjectData)))
			if exists && current.LastSaveID == project.LastSaveID {
				if current.LastSaveHash != project.LastSaveHash {
					return ErrCanvasProjectConflict
				}
				project = current
				return nil
			}
		}
		if exists && (current.DeletedAt != "" || (config.Cfg.CanvasEditProtection && (!project.HasRevision || current.Revision != project.Revision))) {
			return ErrCanvasProjectConflict
		}
		project.Revision = current.Revision + 1
		project.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		var data map[string]any
		if err := json.Unmarshal([]byte(project.ProjectData), &data); err != nil {
			return err
		}
		data["serverRevision"], data["updatedAt"] = project.Revision, project.UpdatedAt
		encoded, err := json.Marshal(data)
		if err != nil {
			return err
		}
		project.ProjectData = string(encoded)
		if !exists {
			return tx.Create(&project).Error
		}
		result := tx.Model(&model.CanvasProject{}).Where("user_id = ? AND id = ? AND deleted_at = '' AND revision = ?", project.UserID, project.ID, current.Revision).Updates(map[string]any{"project_data": project.ProjectData, "updated_at": project.UpdatedAt, "revision": project.Revision, "last_save_id": project.LastSaveID, "last_save_hash": project.LastSaveHash})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrCanvasProjectConflict
		}
		// 高频自动保存只保留每分钟一个前序快照，避免连续拖动画布时产生大量版本记录。
		if guard != nil && guard.Automatic {
			var recent int64
			if err := tx.Model(&model.CanvasProjectRevision{}).Where("user_id = ? AND project_id = ? AND archived_at > ?", project.UserID, project.ID, time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano)).Count(&recent).Error; err != nil {
				return err
			}
			if recent > 0 {
				return nil
			}
		}
		return tx.Create(&model.CanvasProjectRevision{UserID: current.UserID, ProjectID: current.ID, Revision: current.Revision, ProjectData: current.ProjectData, ArchivedAt: project.UpdatedAt}).Error
	})
	return project, err
}

func SaveUserCanvasProjects(
	userID string,
	projects []model.CanvasProject,
) ([]model.CanvasProject, error) {
	for _, project := range projects {
		project.UserID = userID
		if _, err := SaveUserCanvasProject(project); err != nil {
			return nil, err
		}
	}
	return ListUserCanvasProjects(userID)
}

// 用删除墓碑阻止旧页面或迟到的自动保存重新创建已删除画布，并在同一事务校验每个目标的编辑代次。
func SoftDeleteUserCanvasProjects(
	userID string,
	ids []string,
	deletedAt string,
	guards ...map[string]CanvasWriteGuard,
) error {
	ids = uniqueTrimmedValues(ids...)
	if len(ids) == 0 {
		return nil
	}

	db, err := DB()
	if err != nil {
		return err
	}

	records := make([]model.CanvasProject, 0, len(ids))
	for _, id := range ids {
		records = append(records, model.CanvasProject{
			UserID:    strings.TrimSpace(userID),
			ID:        id,
			CreatedAt: deletedAt,
			UpdatedAt: deletedAt,
			DeletedAt: deletedAt,
		})
	}

	return db.Transaction(func(tx *gorm.DB) error {
		if len(guards) > 0 {
			for _, id := range ids {
				if err := validateCanvasWriteGuard(tx, userID, id, guards[0][id]); err != nil {
					return err
				}
			}
		}
		return tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{
				{Name: "user_id"},
				{Name: "id"},
			},
			DoUpdates: clause.AssignmentColumns([]string{
				"project_data",
				"updated_at",
				"deleted_at",
			}),
		}).Create(&records).Error
	})
}

func CleanupDeletedCanvasProjects(before string) error {
	db, err := DB()
	if err != nil {
		return err
	}

	return db.Where(
		"deleted_at <> '' AND deleted_at < ?",
		before,
	).Delete(&model.CanvasProject{}).Error
}
