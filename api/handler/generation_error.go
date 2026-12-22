package handler

import (
	"errors"
	"github.com/tigerowo/infinite-canvas/service"
	"log"
	"net/http"
)

// 日志保留真实异常供排查，响应只返回统一错误文案；提示词整理接口额外标明未提交生成任务。
func failGenerationError(w http.ResponseWriter, r *http.Request, err error) {
	var dialogue *service.VideoDialogueValidationError
	if errors.As(err, &dialogue) {
		writeJSONWithStatus(w, http.StatusUnprocessableEntity, response{Code: 1, Msg: dialogue.Message, Data: map[string]string{"validationCode": "VIDEO_DIALOGUE_VALIDATION"}})
		return
	}
	user, _ := service.UserFromContext(r.Context())
	log.Printf("generation request failed: user=%s route=%s err=%v", user.ID, r.URL.Path, err)
	presented := service.PresentGenerationError(err.Error())
	message := presented.Message
	if r.URL.Path == "/api/v1/video-prompts/prepare" {
		if presented.Code != "H3_DURATION_LIMIT" {
			message = "提示词整理未完成，尚未提交视频任务。" + message
		}
		FailWithStatus(w, http.StatusUnprocessableEntity, message)
		return
	}
	Fail(w, message)
}
