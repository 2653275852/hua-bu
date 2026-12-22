package handler

import (
	"encoding/json"
	"net/url"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/service"
)

func isMiniMaxH3Channel(channel model.ModelChannel, modelName string) bool {
	return service.IsMiniMaxChannel(channel) && service.IsMiniMaxH3ModelName(modelName)
}

// Compshare 渠道可能已经把 /minimax 放进 BaseURL；按主机与路径决定前缀，避免请求地址重复或缺少该段。
func miniMaxH3PathPrefix(channel model.ModelChannel) string {
	baseURL, err := url.Parse(strings.TrimSpace(channel.BaseURL))
	if err != nil || !strings.EqualFold(baseURL.Hostname(), "cp.compshare.cn") {
		return "/v2"
	}
	if strings.HasSuffix(strings.ToLower(strings.TrimRight(baseURL.Path, "/")), "/minimax") {
		return "/v2"
	}
	return "/minimax/v2"
}

// 将 H3 返回的嵌套 task 字段补成画布轮询使用的 task_id、video_url 和 size 别名。
func transformMiniMaxVideoTaskResponse(payload []byte) ([]byte, bool) {
	var root struct {
		Task map[string]any `json:"task"`
	}
	if json.Unmarshal(payload, &root) != nil || root.Task == nil {
		return nil, false
	}
	root.Task["task_id"] = readStringPath(root.Task, "id")
	root.Task["video_url"] = readStringPath(root.Task, "content.url")
	root.Task["size"] = readStringPath(root.Task, "resolution")
	transformed, err := json.Marshal(root.Task)
	return transformed, err == nil
}
