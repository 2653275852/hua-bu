package studio

import (
	"context"
	"encoding/json"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"time"
)

func (s *Server) pollMedia(ctx context.Context) {
	var jobs []MediaJob
	if s.DB.Where("status IN ?", []string{"queued", "submitting", "unknown", "running"}).Order("created_at ASC").Limit(8).Find(&jobs).Error != nil {
		return
	}
	for _, job := range jobs {
		var result MediaResult
		var err error
		jobCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		if job.Status == "queued" {
			claim := s.DB.Model(&MediaJob{}).Where("id = ? AND status = ?", job.ID, "queued").Update("status", "submitting")
			if claim.Error != nil || claim.RowsAffected != 1 {
				cancel()
				continue
			}
			result, err = s.Media.Submit(jobCtx, job)
		} else {
			result, err = s.Media.Lookup(jobCtx, job)
		}
		cancel()
		if err != nil {
			result.Status = "unknown"
			result.Error = err.Error()
		}
		s.DB.Transaction(func(tx *gorm.DB) error {
			var current MediaJob
			if tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, "id = ?", job.ID).Error != nil {
				return nil
			}
			if current.Status == "succeeded" || current.Status == "failed" {
				return nil
			}
			current.Status = result.Status
			current.Submitted = result.Submitted
			current.Error = result.Error
			current.UpstreamID = result.UpstreamID
			current.Result = result.URL
			if e := tx.Save(&current).Error; e != nil {
				return e
			}
			if current.Status == "succeeded" {
				artifact := Artifact{ID: id(), ProjectID: job.ProjectID, Stage: job.Stage, Kind: job.Kind, Title: "生成" + job.Kind, Content: result.URL, Version: 1}
				if e := tx.Create(&artifact).Error; e != nil {
					return e
				}
			}
			// Unknown submission is explicitly distinguishable from a rejected request.
			data, _ := json.Marshal(map[string]any{"jobId": job.ID, "nodeId": job.ID, "stage": job.Stage, "status": current.Status, "code": "media_" + current.Status, "reason": result.Error, "submitted": result.Submitted})
			return addEvent(tx, job.ProjectID, job.RunID, "media_status", string(data))
		})
	}
	var runs []Run
	s.DB.Where("status = ?", "waiting_media").Find(&runs)
	for _, run := range runs {
		var pending, failed int64
		s.DB.Model(&MediaJob{}).Where("run_id = ? AND status NOT IN ?", run.ID, []string{"succeeded", "failed"}).Count(&pending)
		if pending > 0 {
			continue
		}
		s.DB.Model(&MediaJob{}).Where("run_id = ? AND status = ?", run.ID, "failed").Count(&failed)
		updates := map[string]any{"status": "queued"}
		if failed > 0 {
			updates["status"] = "failed"
			updates["error"] = "媒体制作失败，请查看具体任务原因；没有自动重复提交"
		}
		s.DB.Model(&Run{}).Where("id = ? AND status = ?", run.ID, "waiting_media").Updates(updates)
	}
}
