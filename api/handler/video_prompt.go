package handler

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/service"
	"net/http"
)

func PrepareVideoPrompt(w http.ResponseWriter, r *http.Request) {
	videoPromptRequest(w, r, false)
}

func OptimizeVideoPrompt(w http.ResponseWriter, r *http.Request) {
	videoPromptRequest(w, r, true)
}

// 两个入口共用身份和请求校验；普通整理走确定性适配，只有显式优化才调用文本模型并可能扣除额度。
func videoPromptRequest(w http.ResponseWriter, r *http.Request, optimize bool) {
	user, ok := service.UserFromContext(r.Context())
	if !ok {
		FailWithStatus(w, http.StatusUnauthorized, "请先登录")
		return
	}
	var input service.WorkflowRunInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&input); err != nil {
		Fail(w, "提示词整理请求格式无效或过大")
		return
	}
	var prepared *service.VideoPromptPreparation
	var err error
	if optimize {
		prepared, err = service.OptimizeWorkflowVideoPrompt(r.Context(), user, input)
	} else {
		prepared, err = service.PrepareWorkflowVideoPrompt(r.Context(), user, input)
	}
	if err != nil {
		failGenerationError(w, r, err)
		return
	}
	OK(w, prepared)
}
