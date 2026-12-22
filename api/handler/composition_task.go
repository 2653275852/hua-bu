package handler

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/service"
	"net/http"
)

func CreateCompositionTask(w http.ResponseWriter, r *http.Request) {
	if _, ok := service.UserFromContext(r.Context()); !ok {
		Fail(w, "请先登录")
		return
	}
	var input service.CompositionCreateInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10)).Decode(&input); err != nil {
		Fail(w, "合成参数无效")
		return
	}
	task, err := service.CreateCompositionTask(r.Context(), input)
	if err != nil {
		failGenerationError(w, r, err)
		return
	}
	task.Error = service.PublicGenerationError(task.Error)
	OK(w, task)
}

func GetCompositionTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "请先登录")
		return
	}
	task, err := service.GetCompositionTask(user.ID, id)
	if err != nil {
		Fail(w, "合成任务不存在或无权访问")
		return
	}
	task.Error = service.PublicGenerationError(task.Error)
	OK(w, task)
}

func CancelCompositionTask(w http.ResponseWriter, r *http.Request, id string) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "请先登录")
		return
	}
	task, err := service.CancelCompositionTask(user.ID, id)
	if err != nil {
		Fail(w, "合成任务不存在或取消失败")
		return
	}
	task.Error = service.PublicGenerationError(task.Error)
	OK(w, task)
}
