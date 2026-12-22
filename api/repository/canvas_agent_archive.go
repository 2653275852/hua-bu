package repository

import (
	"errors"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var errInvalidCanvasAgentArchive = errors.New("画布Agent归档参数无效")

func SaveUserCanvasAgentArchives(userID, projectID, sessionID string, archives []model.CanvasAgentArchive) error {
	if len(archives) == 0 {
		return nil
	}
	db, err := DB()
	if err != nil {
		return err
	}
	userID, projectID, sessionID = strings.TrimSpace(userID), strings.TrimSpace(projectID), strings.TrimSpace(sessionID)
	for index := range archives {
		archives[index].UserID = userID
		archives[index].ProjectID = projectID
		archives[index].SessionID = sessionID
		archives[index].ArchiveID = strings.TrimSpace(archives[index].ArchiveID)
		if archives[index].ArchiveID == "" || len(archives[index].ArchiveID) > 191 || len(archives[index].Messages) > 32_000 {
			return errInvalidCanvasAgentArchive
		}
	}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "project_id"}, {Name: "session_id"}, {Name: "archive_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"archived_at", "user_text", "summary", "search_text", "node_ids", "tool_names", "estimated_tokens", "messages"}),
	}).Create(&archives).Error
}

func UpsertUserCanvasAgentTurnLog(turn model.CanvasAgentTurnLog) error {
	db, err := DB()
	if err != nil {
		return err
	}
	turn.UserID = strings.TrimSpace(turn.UserID)
	turn.ProjectID = strings.TrimSpace(turn.ProjectID)
	turn.SessionID = strings.TrimSpace(turn.SessionID)
	turn.TurnID = strings.TrimSpace(turn.TurnID)
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "project_id"}, {Name: "session_id"}, {Name: "turn_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"user_text", "assistant_text", "status", "model", "updated_at"}),
	}).Create(&turn).Error
}

func UpsertUserCanvasAgentModelCall(call model.CanvasAgentModelCallLog) error {
	db, err := DB()
	if err != nil {
		return err
	}
	call.UserID = strings.TrimSpace(call.UserID)
	call.ProjectID = strings.TrimSpace(call.ProjectID)
	call.SessionID = strings.TrimSpace(call.SessionID)
	call.TurnID = strings.TrimSpace(call.TurnID)
	var turn model.CanvasAgentTurnLog
	if err := db.First(&turn, "user_id = ? AND project_id = ? AND session_id = ? AND turn_id = ?", call.UserID, call.ProjectID, call.SessionID, call.TurnID).Error; err != nil {
		return err
	}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "project_id"}, {Name: "session_id"}, {Name: "turn_id"}, {Name: "call_no"}},
		DoUpdates: clause.AssignmentColumns([]string{"phase", "purpose", "model", "channel_id", "status", "estimated_input_tokens", "actual_input_tokens", "output_tokens", "request_snapshot", "response_text", "tool_calls", "tool_results", "error_text", "updated_at"}),
	}).Create(&call).Error
}

func ListUserCanvasAgentArchives(userID, projectID, sessionID string, limit int) ([]model.CanvasAgentArchive, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 20_000 {
		limit = 20_000
	}
	var archives []model.CanvasAgentArchive
	err = db.Where("user_id = ? AND project_id = ? AND session_id = ?", strings.TrimSpace(userID), strings.TrimSpace(projectID), strings.TrimSpace(sessionID)).
		Order("archived_at DESC, archive_id DESC").Limit(limit).Find(&archives).Error
	return archives, err
}

// SearchUserCanvasAgentArchiveCandidates filters in SQL and omits message bodies until the small ranked result set is known.
func SearchUserCanvasAgentArchiveCandidates(userID, projectID, sessionID string, terms []string, limit int) ([]model.CanvasAgentArchive, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 2_000 {
		limit = 2_000
	}
	query := db.Model(&model.CanvasAgentArchive{}).
		Select("user_id", "project_id", "session_id", "archive_id", "archived_at", "user_text", "summary", "search_text", "node_ids", "tool_names", "estimated_tokens").
		Where("user_id = ? AND project_id = ? AND session_id = ?", strings.TrimSpace(userID), strings.TrimSpace(projectID), strings.TrimSpace(sessionID))
	if len(terms) > 0 {
		conditions := make([]string, 0, len(terms)*5)
		args := make([]any, 0, len(terms)*5)
		for _, term := range terms {
			pattern := "%" + term + "%"
			conditions = append(conditions, "search_text LIKE ?", "summary LIKE ?", "user_text LIKE ?", "node_ids LIKE ?", "tool_names LIKE ?")
			args = append(args, pattern, pattern, pattern, pattern, pattern)
		}
		query = query.Where("("+strings.Join(conditions, " OR ")+")", args...)
	}
	var records []model.CanvasAgentArchive
	err = query.Order("archived_at DESC").Limit(limit).Find(&records).Error
	return records, err
}

func LoadUserCanvasAgentArchiveEvidence(userID, projectID, sessionID string, archiveIDs []string) ([]model.CanvasAgentArchive, error) {
	if len(archiveIDs) == 0 {
		return []model.CanvasAgentArchive{}, nil
	}
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var records []model.CanvasAgentArchive
	err = db.Where("user_id = ? AND project_id = ? AND session_id = ? AND archive_id IN ?", strings.TrimSpace(userID), strings.TrimSpace(projectID), strings.TrimSpace(sessionID), archiveIDs).Find(&records).Error
	return records, err
}

func DeleteUserCanvasAgentArchives(tx *gorm.DB, userID, projectID string) error {
	return tx.Where("user_id = ? AND project_id = ?", userID, projectID).Delete(&model.CanvasAgentArchive{}).Error
}
