package repository

import (
	"encoding/json"
	"errors"
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

type GenerationHistoryRow struct {
	ID          string
	Kind        string
	UserID      string
	Model       string
	Status      string
	Progress    int
	SourceID    string
	NodeID      string
	URL         string
	Prompt      string
	RequestBody string
	Error       string
	CreatedAt   string
}

// 把分散在各类任务表的记录投影成统一历史行；提示词整理失败来自调用日志，因为它不会创建生成任务。
const generationHistorySQL = `
SELECT id, 'image' AS kind, user_id, model, status, progress, source_id, node_id, image_url AS url, prompt, request_body, error, created_at FROM canvas_image_tasks
UNION ALL SELECT id, 'video', user_id, model, status, progress, source_id, '', video_url, '', request_body, error, created_at FROM video_tasks
UNION ALL SELECT id, 'audio', user_id, model, status, progress, source_id, node_id, audio_url, prompt, request_body, error, created_at FROM canvas_audio_tasks
UNION ALL SELECT id, 'composition', user_id, 'FFmpeg', status, progress, source_id, node_id, url, '', plan_json, error, created_at FROM composition_tasks
UNION ALL SELECT id, 'preparation', user_id, model, 'failed', 0, '', '', '', '', request_body, error, created_at FROM ai_call_logs WHERE endpoint = '/video-prompts/prepare' AND error <> ''
`

func ListGenerationHistory(userID string, q model.Query, status, sourceID string) ([]GenerationHistoryRow, int64, error) {
	db, err := DB()
	if err != nil {
		return nil, 0, err
	}
	q.Normalize()
	query := db.Table("("+generationHistorySQL+") AS history").Where("user_id = ?", userID)
	if q.Type != "" {
		query = query.Where("kind = ?", q.Type)
	}
	if status != "" {
		query = query.Where("status = ?", status)
	}
	if sourceID != "" {
		// 旧版视频记录把画布节点 ID 写入 source_id，新版图片/音频记录写项目 ID；只读取当前用户项目中的节点 ID 兼容两种格式。
		var project model.CanvasProject
		err := db.Select("project_data").Where("user_id = ? AND id = ? AND deleted_at = ?", userID, sourceID, "").Take(&project).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, 0, err
		}
		ids := generationProjectSources(sourceID, project.ProjectData)
		query = query.Where("(source_id IN ? OR node_id IN ?)", ids, ids)
	}
	if q.Date != "" {
		query = query.Where("created_at LIKE ?", q.Date+"%")
	}
	if q.Keyword != "" {
		query = query.Where("(model LIKE ? OR prompt LIKE ? OR id LIKE ?)", "%"+q.Keyword+"%", "%"+q.Keyword+"%", "%"+q.Keyword+"%")
	}
	var total int64
	if err = query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []GenerationHistoryRow
	err = query.Select("id,kind,model,status,progress,source_id,node_id,url,error,created_at").Order("created_at DESC,id DESC").Offset(q.Offset()).Limit(q.PageSize).Scan(&rows).Error
	return rows, total, err
}
func GetGenerationHistory(userID, kind, id string) (GenerationHistoryRow, error) {
	db, err := DB()
	if err != nil {
		return GenerationHistoryRow{}, err
	}
	var row GenerationHistoryRow
	err = db.Table("("+generationHistorySQL+") AS history").Where("user_id = ? AND kind = ? AND id = ?", userID, kind, id).Take(&row).Error
	return row, err
}

// 同时匹配项目 ID 和其节点 ID，并去重，以兼容历史记录中的两种 source_id 约定。
func generationProjectSources(projectID, raw string) []string {
	ids := []string{projectID}
	var project struct{ Nodes []struct{ ID string } }
	if json.Unmarshal([]byte(raw), &project) != nil {
		return ids
	}
	seen := map[string]bool{projectID: true}
	for _, node := range project.Nodes {
		if node.ID != "" && !seen[node.ID] {
			seen[node.ID] = true
			ids = append(ids, node.ID)
		}
	}
	return ids
}
