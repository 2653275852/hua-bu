package handler

import (
	"encoding/json"
	"net/http"

	"github.com/tigerowo/infinite-canvas/service"
)

func AgentModelContextWindow(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Model         string `json:"model"`
		ChannelID     string `json:"channelId"`
		UserChannelID string `json:"userChannelId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		Fail(w, "模型容量查询参数无效")
		return
	}
	capacity, err := service.CurrentAgentModelContextWindow(r.Context(), request.Model, request.ChannelID, request.UserChannelID)
	if err != nil {
		FailError(w, err)
		return
	}
	OK(w, map[string]int{"contextWindow": capacity})
}
