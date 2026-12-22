// 提供三类 Skill 入口：公开读取已启用的系统 Skill、管理当前用户的私人 Skill、
// 管理员维护全部系统 Skill（包括停用项）；权限认证由对应路由中间件负责。

package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func AgentSkills(w http.ResponseWriter, _ *http.Request) {
	items, err := service.ListEnabledSystemAgentSkills()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func AgentSkillFile(w http.ResponseWriter, r *http.Request, id string) {
	// path 是 Skill 包内的逻辑路径；服务层校验相对路径并将 SKILL.md 映射到主正文。
	item, err := service.ReadEnabledSystemAgentSkillFile(id, r.URL.Query().Get("path"))
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, item)
}

func UserAgentSkills(w http.ResponseWriter, r *http.Request) {
	items, err := service.ListCurrentUserAgentSkills(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func SaveUserAgentSkill(w http.ResponseWriter, r *http.Request) {
	var item model.AgentSkill
	if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
		Fail(w, "Skill 数据格式错误")
		return
	}
	// 用户归属和 Skill 来源以登录上下文为准，不采信请求体中的归属字段。
	saved, err := service.SaveCurrentUserAgentSkill(r.Context(), item)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func DeleteUserAgentSkill(w http.ResponseWriter, r *http.Request, id string) {
	if err := service.DeleteCurrentUserAgentSkill(r.Context(), id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}

func AdminAgentSkills(w http.ResponseWriter, _ *http.Request) {
	items, err := service.ListSystemAgentSkills()
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func AdminAgentSkillFiles(w http.ResponseWriter, _ *http.Request, id string) {
	items, err := service.ListSystemAgentSkillFiles(id)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, items)
}

func AdminSaveAgentSkill(w http.ResponseWriter, r *http.Request) {
	var item model.AgentSkill
	if err := json.NewDecoder(r.Body).Decode(&item); err != nil {
		Fail(w, "Skill 数据格式错误")
		return
	}
	saved, err := service.SaveSystemAgentSkill(item)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, saved)
}

func AdminDeleteAgentSkill(w http.ResponseWriter, _ *http.Request, id string) {
	if err := service.DeleteSystemAgentSkill(id); err != nil {
		FailError(w, err)
		return
	}
	OK(w, true)
}
