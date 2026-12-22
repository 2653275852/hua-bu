package handler

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/service"
	"net/http"
)

func CreateLyricAlignment(w http.ResponseWriter, r *http.Request) {
	var in service.LyricAlignmentInput
	if e := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in); e != nil {
		Fail(w, "唱词对齐参数无效")
		return
	}
	v, e := service.CreateLyricAlignment(r.Context(), in)
	if e != nil {
		FailError(w, e)
		return
	}
	OK(w, v)
}
func GetLyricAlignment(w http.ResponseWriter, r *http.Request, id string) {
	u, ok := service.UserFromContext(r.Context())
	if !ok {
		Fail(w, "请先登录")
		return
	}
	v, e := service.GetLyricAlignment(u.ID, id)
	if e != nil {
		Fail(w, "唱词对齐任务不存在或无权访问")
		return
	}
	OK(w, v)
}
