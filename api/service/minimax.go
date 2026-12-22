package service

import (
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
)

const ModelChannelProtocolMiniMax = "minimax"

func MiniMaxModels() []string {
	return []string{"MiniMax-H3"}
}

func GrsaiModels() []string {
	return []string{"gpt-image-2", "gpt-image-2-vip", "gpt-image-2.5", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"}
}

func IsMiniMaxChannel(channel model.ModelChannel) bool {
	return strings.EqualFold(strings.TrimSpace(channel.Protocol), ModelChannelProtocolMiniMax)
}

func IsMiniMaxH3ModelName(modelName string) bool {
	return strings.EqualFold(strings.TrimSpace(modelName), "MiniMax-H3")
}
