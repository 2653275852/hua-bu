// 文件职责：按用户读取、校验、保存和软删除画布 JSON，并通过 serverRevision 防止旧副本覆盖新保存。
package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type canvasProjectMetadata struct {
	ID        string  `json:"id"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
	Revision  *uint64 `json:"serverRevision"`
}

func canvasProjectFromRaw(
	userID string,
	raw json.RawMessage,
) (model.CanvasProject, error) {
	var metadata canvasProjectMetadata
	if len(raw) == 0 || json.Unmarshal(raw, &metadata) != nil {
		return model.CanvasProject{}, safeMessageError{message: "画布项目数据无效，请检查画布内容后重试"}
	}

	metadata.ID = strings.TrimSpace(metadata.ID)
	metadata.CreatedAt = strings.TrimSpace(metadata.CreatedAt)
	metadata.UpdatedAt = strings.TrimSpace(metadata.UpdatedAt)
	if metadata.ID == "" || metadata.CreatedAt == "" ||
		metadata.UpdatedAt == "" {
		return model.CanvasProject{}, safeMessageError{message: "画布项目数据无效，缺少画布 ID 或创建、更新时间，请刷新页面后重试"}
	}

	revision := uint64(0)
	if metadata.Revision != nil {
		revision = *metadata.Revision
	}
	return model.CanvasProject{
		Revision: revision, HasRevision: metadata.Revision != nil,
		UserID:      strings.TrimSpace(userID),
		ID:          metadata.ID,
		ProjectData: string(raw),
		CreatedAt:   metadata.CreatedAt,
		UpdatedAt:   metadata.UpdatedAt,
	}, nil
}

func canvasProjectData(
	projects []model.CanvasProject,
) []json.RawMessage {
	result := make([]json.RawMessage, 0, len(projects))
	for _, project := range projects {
		if strings.TrimSpace(project.ProjectData) != "" {
			var data map[string]any
			if json.Unmarshal([]byte(project.ProjectData), &data) != nil {
				continue
			}
			data["serverRevision"] = project.Revision
			encoded, err := json.Marshal(data)
			if err == nil {
				result = append(result, encoded)
			}
		}
	}
	return result
}

func CurrentUserCanvasProjects(
	ctx context.Context,
) ([]json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}

	projects, err := repository.ListUserCanvasProjects(user.ID)
	if err != nil {
		return nil, err
	}
	return canvasProjectData(projects), nil
}

func CurrentUserCanvasProjectSummaries(ctx context.Context) ([]json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	summaries, err := repository.ListUserCanvasProjectSummaries(user.ID)
	if err != nil {
		return nil, err
	}
	result := make([]json.RawMessage, 0, len(summaries))
	for _, summary := range summaries {
		encoded, marshalErr := json.Marshal(map[string]any{
			"id": summary.ID, "title": summary.Title, "createdAt": summary.CreatedAt, "updatedAt": summary.UpdatedAt,
			"serverRevision": summary.Revision, "nodes": []any{}, "connections": []any{},
			"nodeCount": summary.NodeCount, "connectionCount": summary.ConnectionCount, "isSummary": true,
		})
		if marshalErr == nil {
			result = append(result, encoded)
		}
	}
	return result, nil
}

func CurrentUserCanvasProject(ctx context.Context, projectID string) (json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	project, err := repository.GetUserCanvasProject(user.ID, projectID)
	if err != nil {
		return nil, err
	}
	projects := canvasProjectData([]model.CanvasProject{project})
	if len(projects) == 0 {
		return nil, errors.New("画布数据无效")
	}
	return projects[0], nil
}

// 校验登录会话和 revision 后仅写项目 JSON；服务器返回的 revision 用于下一次自动保存防止旧副本覆盖。
func SaveCurrentUserCanvasProject(
	ctx context.Context,
	raw json.RawMessage,
	guards ...repository.CanvasWriteGuard,
) (json.RawMessage, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}

	project, err := canvasProjectFromRaw(user.ID, raw)
	if err != nil {
		return nil, err
	}
	if err := repository.CheckCanvasProjectRevision(project); err != nil {
		return nil, err
	}
	if len(guards) > 0 && guards[0].ArchiveStorageVersion >= 1 {
		raw, err = ExternalizeCanvasProjectArchives(user.ID, raw)
		if err != nil {
			return nil, err
		}
	}
	project.ProjectData = string(raw)
	saved, err := repository.SaveUserCanvasProject(project, guards...)
	if err != nil {
		return nil, err
	}
	if saved.DeletedAt != "" {
		return nil, errors.New("画布项目已删除")
	}
	return json.RawMessage(saved.ProjectData), nil
}

func DeleteCurrentUserCanvasProjects(
	ctx context.Context,
	projectIDs []string,
	guards ...map[string]repository.CanvasWriteGuard,
) error {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return errors.New("请先登录")
	}

	for _, projectID := range projectIDs {
		if strings.TrimSpace(projectID) != "" {
			return repository.SoftDeleteUserCanvasProjects(
				user.ID,
				projectIDs,
				time.Now().UTC().Format(time.RFC3339Nano),
				guards...,
			)
		}
	}
	return errors.New("画布项目参数无效")
}
