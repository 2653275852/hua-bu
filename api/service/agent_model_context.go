package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

func CurrentAgentModelContextWindow(ctx context.Context, modelName, channelID, userChannelID string) (int, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return 0, errors.New("请先登录")
	}
	modelName = strings.TrimSpace(modelName)
	if modelName == "" {
		return 0, errors.New("缺少模型名称")
	}

	var channel model.ModelChannel
	var err error
	if strings.TrimSpace(userChannelID) != "" {
		channel, err = SelectUserLocalModelChannelForModel(user.ID, modelName, userChannelID)
	} else {
		if !UserCanUseRemoteModelChannel(user) {
			return 0, errors.New("当前账号未开放云端渠道")
		}
		channel, err = SelectModelChannelForModel(modelName, channelID, true)
	}
	if err != nil {
		return 0, err
	}
	return fetchAgentModelContextWindow(ctx, channel, modelName)
}

func fetchAgentModelContextWindow(ctx context.Context, channel model.ModelChannel, modelName string) (int, error) {
	if channel.ContextWindow >= 4096 && channel.ContextWindow <= 4194304 {
		return channel.ContextWindow, nil
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, BuildModelChannelURL(channel, "/models"), nil)
	if err != nil {
		return 0, err
	}
	SetModelChannelAuthHeader(request, channel)
	response, err := adminModelHTTPClient.Do(request)
	if err != nil {
		return 0, errors.New("读取模型上下文容量失败")
	}
	defer response.Body.Close()
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return 0, errors.New("模型服务未提供可读取的上下文容量")
	}
	decoder := json.NewDecoder(response.Body)
	var raw map[string]json.RawMessage
	if err := decoder.Decode(&raw); err != nil {
		return 0, errors.New("模型服务返回的模型列表无法解析")
	}
	var rows []map[string]json.RawMessage
	if err := json.Unmarshal(raw["data"], &rows); err != nil {
		return 0, errors.New("模型服务返回的模型列表无法解析")
	}
	for _, row := range rows {
		var id string
		_ = json.Unmarshal(row["id"], &id)
		if id != modelName {
			continue
		}
		for _, key := range []string{"max_model_len", "context_length", "context_window", "max_context_length", "max_position_embeddings", "model_max_length"} {
			if capacity := parseModelContextCapacity(row[key]); capacity >= 4096 {
				return capacity, nil
			}
		}
		return 0, errors.New("模型服务没有返回该模型的上下文容量")
	}
	return 0, errors.New("模型服务的模型列表中没有当前所选模型")
}

func parseModelContextCapacity(raw json.RawMessage) int {
	var number json.Number
	if json.Unmarshal(raw, &number) == nil {
		value, err := number.Int64()
		if err == nil && value > 0 && value <= 4194304 {
			return int(value)
		}
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		value, err := json.Number(strings.TrimSpace(text)).Int64()
		if err == nil && value > 0 && value <= 4194304 {
			return int(value)
		}
	}
	return 0
}
