package studio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"strings"
	"time"
)

func (s *Server) Work(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.Tick(ctx)
		}
	}
}

// Each tick owns one durable model/tool step. No browser connection is involved.
func (s *Server) Tick(ctx context.Context) {
	s.pollMedia(ctx)
	var candidate Run
	if s.DB.Where("status = ? OR (status = ? AND lease_until < ?)", "queued", "running", time.Now()).Order("created_at ASC").First(&candidate).Error != nil {
		return
	}
	lease := id()
	until := time.Now().Add(3 * time.Minute)
	claimed := s.DB.Model(&Run{}).Where("id = ? AND (status = ? OR (status = ? AND lease_until < ?))", candidate.ID, "queued", "running", time.Now()).Updates(map[string]any{"status": "running", "lease": lease, "lease_until": until})
	if claimed.Error != nil || claimed.RowsAffected != 1 {
		return
	}
	candidate.Lease = lease
	candidate.Status = "running"
	if err := s.step(ctx, &candidate); err != nil {
		s.finishError(candidate, err.Error())
	}
}
func (s *Server) finishError(r Run, message string) {
	s.DB.Transaction(func(tx *gorm.DB) error {
		update := tx.Model(&Run{}).Where("id = ? AND lease = ? AND status = ?", r.ID, r.Lease, "running").Updates(map[string]any{"status": "failed", "error": message, "lease": ""})
		if update.Error != nil {
			return update.Error
		}
		if update.RowsAffected == 1 {
			return addEvent(tx, r.ProjectID, r.ID, "failed", message)
		}
		return nil
	})
}
func (s *Server) step(ctx context.Context, r *Run) error {
	var p Project
	if e := s.DB.First(&p, "id = ?", r.ProjectID).Error; e != nil {
		return e
	}
	var transcript []map[string]any
	if json.Unmarshal([]byte(r.Transcript), &transcript) != nil {
		return errors.New("后端运行上下文损坏")
	}
	// A persisted model tool request is resumed before asking the model again.
	if call := pendingCall(transcript); call != nil {
		return s.executeTool(*r, p, transcript, call)
	}
	if r.Steps >= 80 {
		return errors.New("已达到本轮80步上限，成果已保存，请检查后继续")
	}
	snapshot, e := s.snapshot(p.AccountID, p.ID)
	if e != nil {
		return e
	}
	state, _ := json.Marshal(snapshot)
	pol, _ := policy(p.Scene)
	system := "你是服务器端创作Agent。" + pol.Goal + "\n当前阶段=" + p.Stage + "；连续授权终点=" + p.AuthorizedThrough + "。只能修改当前阶段；默认完成当前阶段后等待人工确认。授权范围内用complete_stage按顺序推进，到终点必须停止。\n必须调用save_artifact保存实际成果，再complete_stage；不能把口头回复当作保存。媒体必须调用generate_media，不能伪造URL或成功回执。生成状态未知时只查询原任务。仅对话与画布是同一内容的展示，不能因切换而重新生成。已有素材/剧本不得擅自替换。禁止生成或重建受保护音乐。\n当前项目：" + string(state)
	messages := append([]map[string]any{{"role": "system", "content": system}}, transcript...)
	modelCtx, cancel := context.WithTimeout(ctx, 110*time.Second)
	defer cancel()
	reply, e := s.Model.Turn(modelCtx, messages, toolSchemas())
	if e != nil {
		return e
	}
	reply["role"] = "assistant"
	transcript = append(transcript, reply)
	raw, _ := json.Marshal(transcript)
	return s.DB.Transaction(func(tx *gorm.DB) error {
		var live Run
		if e := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND lease = ? AND status = ?", r.ID, r.Lease, "running").First(&live).Error; e != nil {
			return nil
		}
		updates := map[string]any{"transcript": string(raw), "steps": live.Steps + 1, "status": "queued", "lease": ""}
		calls, _ := reply["tool_calls"].([]any)
		content, _ := reply["content"].(string)
		if len(calls) == 0 {
			updates["status"] = "awaiting_confirmation"
			if strings.TrimSpace(content) == "" {
				return errors.New("模型返回空消息且没有工具操作")
			}
		}
		if e := tx.Model(&live).Updates(updates).Error; e != nil {
			return e
		}
		if strings.TrimSpace(content) != "" {
			if e := tx.Create(&Message{ProjectID: p.ID, Role: "assistant", Content: content}).Error; e != nil {
				return e
			}
		}
		return addEvent(tx, p.ID, r.ID, "model_step", fmt.Sprintf("后端已完成第%d次模型调用", live.Steps+1))
	})
}
func pendingCall(messages []map[string]any) map[string]any {
	// Find the latest assistant tool request and its matching durable receipts.
	for i := len(messages) - 1; i >= 0; i-- {
		calls, ok := messages[i]["tool_calls"].([]any)
		if !ok {
			continue
		}
		done := map[string]bool{}
		for _, m := range messages[i+1:] {
			if v, ok := m["tool_call_id"].(string); ok {
				done[v] = true
			}
		}
		for _, raw := range calls {
			call, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			key, _ := call["id"].(string)
			if !done[key] {
				return call
			}
		}
		return nil
	}
	return nil
}
func toolSchemas() []map[string]any {
	makeTool := func(name, description string, props map[string]any, required []string) map[string]any {
		return map[string]any{"type": "function", "function": map[string]any{"name": name, "description": description, "parameters": map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}}}
	}
	str := func(description string) map[string]any {
		return map[string]any{"type": "string", "description": description}
	}
	return []map[string]any{
		makeTool("save_artifact", "保存当前阶段成果新版本，历史版本保留", map[string]any{"title": str("成果名称"), "content": str("完整成果正文，可使用Markdown或结构化JSON文本")}, []string{"title", "content"}),
		makeTool("generate_media", "向服务器媒体队列提交一项任务，服务端决定阶段权限", map[string]any{"kind": map[string]any{"type": "string", "enum": []string{"image", "video", "audio", "composition"}}, "prompt": str("明确的制作要求；audio只用于用户要求的对白或音效")}, []string{"kind", "prompt"}),
		makeTool("complete_stage", "当前阶段实际成果已保存后交付；后端校验授权并决定推进或等待", map[string]any{}, []string{}),
	}
}
func (s *Server) executeTool(r Run, p Project, transcript []map[string]any, call map[string]any) error {
	callID, _ := call["id"].(string)
	fn, _ := call["function"].(map[string]any)
	name, _ := fn["name"].(string)
	arguments, _ := fn["arguments"].(string)
	if callID == "" {
		return errors.New("模型工具调用缺少ID")
	}
	var args map[string]string
	parseErr := json.Unmarshal([]byte(arguments), &args)
	return s.DB.Transaction(func(tx *gorm.DB) error {
		var live Run
		if tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND lease = ? AND status = ?", r.ID, r.Lease, "running").First(&live).Error != nil {
			return nil
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&p, "id = ?", p.ID).Error; err != nil {
			return err
		}
		pol, _ := policy(p.Scene)
		status := "queued"
		result := map[string]any{"ok": true, "stage": p.Stage}
		blocked := func(code, reason string) {
			result = map[string]any{"ok": false, "nodeId": nil, "stage": p.Stage, "code": code, "reason": reason, "submitted": false}
		}
		if parseErr != nil {
			blocked("invalid_arguments", "工具参数必须为字符串字段对象")
		} else {
			switch name {
			case "save_artifact":
				if strings.TrimSpace(args["title"]) == "" || strings.TrimSpace(args["content"]) == "" {
					blocked("empty_artifact", "成果名称和正文不能为空")
					break
				}
				var latest Artifact
				tx.Where("project_id = ? AND stage = ?", p.ID, p.Stage).Order("version DESC").First(&latest)
				artifact := Artifact{ID: id(), ProjectID: p.ID, Stage: p.Stage, Kind: pol.Kinds[p.Stage], Title: args["title"], Content: args["content"], Version: latest.Version + 1}
				if e := tx.Create(&artifact).Error; e != nil {
					return e
				}
				p.Revision++
				if e := tx.Save(&p).Error; e != nil {
					return e
				}
				result["artifact"] = artifact
			case "generate_media":
				kind := args["kind"]
				minimum := "media"
				if kind == "image" {
					minimum = "assets"
				}
				if kind == "composition" {
					minimum = "composition"
				}
				if kind != "image" && kind != "video" && kind != "audio" && kind != "composition" {
					blocked("invalid_media_kind", "不支持的媒体类型")
					break
				}
				if stageIndex(pol, p.Stage) < stageIndex(pol, minimum) {
					blocked("stage_required", "请先完成并确认前置阶段")
					break
				}
				if strings.TrimSpace(args["prompt"]) == "" {
					blocked("empty_prompt", "媒体制作要求不能为空")
					break
				}
				var assets []Artifact
				if e := tx.Where("project_id = ?", p.ID).Find(&assets).Error; e != nil {
					return e
				}
				contextData, _ := json.Marshal(map[string]any{"scene": p.Scene, "brief": json.RawMessage(p.Data), "artifacts": assets})
				job := MediaJob{ID: digest(r.ID + ":" + callID), ProjectID: p.ID, RunID: r.ID, Stage: p.Stage, Kind: kind, Prompt: args["prompt"], Context: string(contextData), Status: "queued"}
				if e := tx.Create(&job).Error; e != nil {
					return e
				}
				result["jobId"] = job.ID
				result["submitted"] = false
				result["status"] = "queued"
				status = "waiting_media"
			case "complete_stage":
				// Never change the business stage while other calls from the same
				// model response still refer to the old stage.
				if pendingToolCount(transcript) > 1 {
					blocked("pending_tools", "请先执行同批次其他工具，再单独交付阶段")
					break
				}
				if e := requireStageMedia(tx, p); e != nil {
					blocked("media_required", e.Error())
					break
				}
				var count int64
				tx.Model(&Artifact{}).Where("project_id = ? AND stage = ?", p.ID, p.Stage).Count(&count)
				if count == 0 {
					blocked("artifact_required", "当前阶段还没有已保存成果")
					break
				}
				i, target := stageIndex(pol, p.Stage), stageIndex(pol, p.AuthorizedThrough)
				if target > i && i < len(pol.Stages)-1 {
					p.Stage = pol.Stages[i+1]
					p.Revision++
					if e := tx.Save(&p).Error; e != nil {
						return e
					}
					result["nextStage"] = p.Stage
				} else {
					p.AuthorizedThrough = ""
					p.Revision++
					if e := tx.Save(&p).Error; e != nil {
						return e
					}
					status = "awaiting_confirmation"
					result["awaitingConfirmation"] = true
				}
			default:
				blocked("unknown_tool", "服务器未注册此工具")
			}
		}
		receipt, _ := json.Marshal(result)
		transcript = append(transcript, map[string]any{"role": "tool", "tool_call_id": callID, "content": string(receipt)})
		raw, _ := json.Marshal(transcript)
		if e := tx.Model(&live).Updates(map[string]any{"transcript": string(raw), "status": status, "lease": ""}).Error; e != nil {
			return e
		}
		return addEvent(tx, p.ID, r.ID, "tool_result", string(receipt))
	})
}

func pendingToolCount(messages []map[string]any) int {
	for i := len(messages) - 1; i >= 0; i-- {
		calls, ok := messages[i]["tool_calls"].([]any)
		if !ok {
			continue
		}
		done := map[string]bool{}
		for _, m := range messages[i+1:] {
			if key, ok := m["tool_call_id"].(string); ok {
				done[key] = true
			}
		}
		count := 0
		for _, raw := range calls {
			if call, ok := raw.(map[string]any); ok {
				key, _ := call["id"].(string)
				if !done[key] {
					count++
				}
			}
		}
		return count
	}
	return 0
}

func requireStageMedia(tx *gorm.DB, p Project) error {
	if p.Stage != "media" && p.Stage != "composition" {
		return nil
	}
	var complete int64
	q := tx.Model(&MediaJob{}).Where("project_id = ? AND stage = ? AND status = ?", p.ID, p.Stage, "succeeded")
	if p.Stage == "composition" {
		q = q.Where("kind = ?", "composition")
	}
	if err := q.Count(&complete).Error; err != nil {
		return err
	}
	if complete == 0 {
		return errors.New("当前阶段尚无真实完成的媒体结果，不能把制作计划当作交付")
	}
	return nil
}
