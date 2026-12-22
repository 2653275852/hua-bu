package service

import (
	"errors"
	"github.com/tigerowo/infinite-canvas/model"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const optimizedH3WorkflowID = "minimax_h3_optimized_api.json"

var legacyH3ID = regexp.MustCompile(`^workflow[1-5]_generated_api\.json$`)

func isLegacyH3WorkflowID(id string) bool { return legacyH3ID.MatchString(id) }
// 通过工作流图中的实际 H3 reference/upscaler 节点识别版本，不依赖可能被管理员改名的显示标题。
func isOptimizedH3Workflow(entry model.WorkflowEntry) bool {
	ref, _ := entry.WorkflowJSON["265"].(map[string]any)
	upscaler, _ := entry.WorkflowJSON["140"].(map[string]any)
	return ref["class_type"] == "MiniMaxH3ReferenceToVideo" && upscaler["class_type"] == "MinimaxH3LatentUpscaler3D"
}
func normalizeOptimizedH3Input(input *WorkflowRunInput) {
	if input.H3 == nil {
		return
	}
	h := *input.H3
	// 旧版 image 模式草稿迁移为 reference 条件生成，不再隐式承诺首尾帧构图。
	if h.Mode == "" || h.Mode == "image" {
		h.Mode = "reference"
	}
	if h.AspectRatio == "" {
		h.AspectRatio = "16:9"
	}
	if h.Megapixels == 0 {
		// 只为缺少 MP 的旧客户端从分辨率标签补值；新请求以 MP 为唯一依据，过期显示标签不能覆盖显式 MP。
		if mp, ok := map[string]float64{"544P": .2, "832P": .5, "1024P": .8, "1152P": 1}[h.Resolution]; ok {
			h.Megapixels = mp
		} else if h.Resolution == "" {
			h.Megapixels = .2
		} else {
			height, err := strconv.ParseFloat(strings.TrimSuffix(h.Resolution, "P"), 64)
			parts := strings.Split(h.AspectRatio, ":")
			if err == nil && len(parts) == 2 {
				a, _ := strconv.ParseFloat(parts[0], 64)
				b, _ := strconv.ParseFloat(parts[1], 64)
				h.Megapixels = math.Pow(height/1.5, 2) * math.Max(a/b, b/a) / 1048576
			}
		}
	}
	if h.Megapixels > 0 && !math.IsInf(h.Megapixels, 0) && !math.IsNaN(h.Megapixels) {
		h.Resolution = optimizedH3ResolutionLabel(h.Megapixels)
		input.VideoQuality = h.Resolution
	}
	input.H3 = &h
}

func optimizedH3ResolutionLabel(mp float64) string {
	switch {
	case mp <= .2:
		return "544P"
	case mp <= .5:
		return "832P"
	case mp <= .8:
		return "1024P"
	default:
		return "1152P"
	}
}
func validateOptimizedH3Input(input *WorkflowRunInput) error {
	normalizeOptimizedH3Input(input)
	if input.H3 == nil {
		return errors.New("请填写 H3 优化版参数")
	}
	h := input.H3
	if strings.TrimSpace(input.Prompt) == "" {
		return errors.New("请输入视频提示词")
	}
	if input.SourceVideo != "" {
		return errors.New("优化版不支持独立源视频精修，请作为参考视频添加")
	}
	if h.Mode != "reference" {
		return errors.New("优化版仅提供参考生视频，不提供数字人驱动模式")
	}
	for _, s := range h.Segments {
		if strings.TrimSpace(s.Prompt) != "" {
			return errors.New("旧分段配置不能直接运行，请将镜头描述整理为一条提示词并设置总时长")
		}
	}
	if len(input.ReferenceImages) > 9 || len(input.ReferenceVideos) > 3 || len(input.ReferenceAudios) > 3 {
		return errors.New("优化版最多 9 张图片、3 个参考视频、3 条参考音频")
	}
	if !slices.Contains([]string{"1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"}, h.AspectRatio) {
		return errors.New("画幅比例无效")
	}
	if !slices.Contains([]string{"360P", "416P", "480P", "540P", "544P", "640P", "720P", "768P", "832P", "928P", "1024P", "1080P", "1152P"}, h.Resolution) {
		return errors.New("清晰度无效")
	}
	mp := h.Megapixels
	if mp == 0 {
		height, _ := strconv.ParseFloat(strings.TrimSuffix(h.Resolution, "P"), 64)
		parts := strings.Split(h.AspectRatio, ":")
		a, _ := strconv.ParseFloat(parts[0], 64)
		b, _ := strconv.ParseFloat(parts[1], 64)
		ratio := math.Max(a/b, b/a)
		mp = math.Pow(height/1.5, 2) * ratio / 1048576
	}
	if math.IsNaN(mp) || math.IsInf(mp, 0) || mp < 0.1 || mp > 1.0 {
		return errors.New("当前 24GB 测试配置限制基础面积为 0.1～1.0 MP，请降低清晰度")
	}
	limit := 40.0
	if mp > 0.8 {
		limit = 10
	} else if mp > 0.5 {
		limit = 14
	} else if mp > 0.2 {
		limit = 20
	}
	if math.IsNaN(h.Seconds) || math.IsInf(h.Seconds, 0) || h.Seconds < 0.2 || h.Seconds > limit {
		return errors.New("24GB CUDA13 tested limits: 0.2MP max40s, 0.5MP max20s, 0.8MP max14s, 1MP max10s")
	}
	return validateH3SegmentMedia(input.Prompt, len(input.ReferenceImages), len(input.ReferenceVideos), len(input.ReferenceAudios), false)
}
