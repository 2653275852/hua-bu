package handler

import (
	"encoding/json"
	"github.com/tigerowo/infinite-canvas/repository"
	"net/http"

	"github.com/tigerowo/infinite-canvas/service"
)

func UserConfig(w http.ResponseWriter, r *http.Request) {
	config, err := service.CurrentUserConfig(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, config)
}

func SaveUserModelConfig(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Config json.RawMessage `json:"config"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 129<<20)).Decode(&request); err != nil || len(request.Config) == 0 {
		Fail(w, "配置内容不能为空")
		return
	}
	config, err := service.SaveCurrentUserModelConfig(r.Context(), request.Config)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, config)
}

// 删除请求为每个画布携带当前编辑代次；批量删除也逐项校验会话与编辑租约，拒绝旧页面误删新版本。
func DeleteUserCanvasProjects(w http.ResponseWriter, r *http.Request) {
	var request struct {
		IDs         []string `json:"ids"`
		EditorID    string
		Generations map[string]uint64
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
		len(request.IDs) == 0 {
		Fail(w, "画布项目参数无效")
		return
	}
	session, err := canvasSessionID(r)
	if err != nil {
		failCanvasWrite(w, err)
		return
	}
	guards := make(map[string]repository.CanvasWriteGuard)
	for _, id := range request.IDs {
		guards[id] = repository.CanvasWriteGuard{SessionID: session, EditorID: request.EditorID, Generation: request.Generations[id]}
	}
	if err := service.DeleteCurrentUserCanvasProjects(
		r.Context(),
		request.IDs, guards,
	); err != nil {
		failCanvasWrite(w, err)
		return
	}
	OK(w, map[string]bool{"deleted": true})
}

func UserImageHistory(w http.ResponseWriter, r *http.Request) {
	data, err := service.CurrentUserImageHistory(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, json.RawMessage(data))
}

func SaveUserImageHistory(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Data) == 0 {
		Fail(w, "数据内容不能为空")
		return
	}
	data, err := service.SaveCurrentUserImageHistory(r.Context(), request.Data)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, json.RawMessage(data))
}

func UserAssetData(w http.ResponseWriter, r *http.Request) {
	data, err := service.CurrentUserAssetData(r.Context())
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, json.RawMessage(data))
}

func SaveUserAssetData(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Data) == 0 {
		Fail(w, "数据内容不能为空")
		return
	}
	data, err := service.SaveCurrentUserAssetData(r.Context(), request.Data)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, json.RawMessage(data))
}
