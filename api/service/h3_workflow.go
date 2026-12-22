package service

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

// 内嵌经过验证的 H3 优化版工作流图；API 负责参数/权限校验，实际节点提交和运行由 Bridge 执行。
//
//go:embed h3-workflows/*.json
var H3APIWorkflows embed.FS

var h3SegmentMediaTag = regexp.MustCompile(`(?i)<(Picture|Video|Audio)\s+([0-9]+)>|@?(图片|视频|音频)\s*([1-9][0-9]*)`)

func validateH3SegmentMedia(prompt string, images, videos, audios int, digitalHuman bool) error {
	totals := map[string]int{"picture": images, "video": videos, "audio": audios}
	used := map[string]map[int]bool{"picture": {}, "video": {}, "audio": {}}
	for _, tag := range h3SegmentMediaTag.FindAllStringSubmatch(prompt, -1) {
		kind, ordinal := strings.ToLower(tag[1]), tag[2]
		if kind == "" {
			kind = map[string]string{"图片": "picture", "视频": "video", "音频": "audio"}[tag[3]]
			ordinal = tag[4]
		}
		index, err := strconv.Atoi(ordinal)
		if err != nil || index < 1 || index > totals[kind] {
			return fmt.Errorf("引用了未添加的素材：%s", tag[0])
		}
		if kind != "audio" || !digitalHuman {
			used[kind][index] = true
		}
	}
	if len(used["picture"]) > 9 || len(used["video"]) > 3 || len(used["audio"]) > 3 {
		return errors.New("每段最多使用 9 张图、3 个视频、3 条音频")
	}
	return nil
}

func isH3Workflow(entry model.WorkflowEntry) bool {
	if entry.Provider != "comfyui" {
		return false
	}
	if isOptimizedH3Workflow(entry) {
		return true
	}
	for _, raw := range entry.WorkflowJSON {
		node, _ := raw.(map[string]any)
		switch node["class_type"] {
		case "MiniMaxH3Easy", "MiniMaxH3EasySelectedVideoContext", "MiniMaxH3EasyContextSegments":
			return true
		}
	}
	return false
}

func h3MaxSeconds(resolution string) float64 {
	switch resolution {
	case "360P":
		return 15
	case "416P":
		return 14
	case "480P":
		return 13
	case "540P":
		return 12
	case "640P":
		return 11
	case "768P":
		return 9.5
	case "832P":
		return 9
	case "928P":
		return 8.5
	case "1024P", "1080P":
		return 8
	default:
		return 10
	}
}

// 根据实际工作流图判断分段/源视频能力；管理员可绕过时长上限，但不能绕过类型、素材和数值合法性校验。
func validateH3WorkflowInput(entry model.WorkflowEntry, input *WorkflowRunInput, roles ...model.UserRole) error {
	if isOptimizedH3Workflow(entry) {
		return validateOptimizedH3Input(input)
	}
	segmented, selected := false, false
	for _, raw := range entry.WorkflowJSON {
		node, _ := raw.(map[string]any)
		segmented = segmented || node["class_type"] == "MiniMaxH3EasyContextSegments"
		selected = selected || node["class_type"] == "MiniMaxH3EasySelectedVideoContext"
	}
	if input.SourceVideo != "" {
		if !selected {
			return errors.New("仅工作流 2 接受独立源视频")
		}
		if err := validateWorkflowMedia(input.SourceVideo, "video:source"); err != nil {
			return err
		}
	} else if selected {
		return errors.New("工作流 2 需要单独上传源视频")
	}
	limits := [3]int{9, 3, 3}
	if segmented {
		limits = [3]int{27, 9, 9}
	}
	if len(input.ReferenceImages) > limits[0] || len(input.ReferenceVideos) > limits[1] || len(input.ReferenceAudios) > limits[2] {
		return errors.New("H3 参考素材数量超过工作流限制")
	}
	if input.H3 == nil {
		return errors.New("请填写 H3 部署版参数")
	}
	h3 := input.H3
	admin := len(roles) > 0 && roles[0] == model.UserRoleAdmin
	maxSeconds := h3MaxSeconds(h3.Resolution)
	if admin {
		maxSeconds = math.Inf(1)
	}
	if h3.KeyframeRole != "" && h3.KeyframeRole != "first" && h3.KeyframeRole != "last" {
		return errors.New("首尾帧类型无效")
	}
	if !segmented && strings.TrimSpace(input.Prompt) == "" {
		return errors.New("请输入视频提示词")
	}
	if !segmented && (h3.Mode == "" || h3.Mode == "image") && (len(input.ReferenceImages) > 2 || len(input.ReferenceVideos) > 0 || len(input.ReferenceAudios) > 0) {
		return errors.New("当前生成模式与所选素材不兼容：图生 / 首尾帧模式仅支持最多两张图片。请移除参考视频和音频，或切换到参考生视频模式")
	}
	if h3.Mode == "digital_human" && len(input.ReferenceAudios) != 1 {
		return errors.New("数字人模式需要且仅接受一条驱动音频")
	}
	if !segmented && h3.Mode == "digital_human" && len(input.ReferenceImages)+len(input.ReferenceVideos) == 0 {
		return errors.New("数字人模式还需要至少一张参考图或一个参考视频")
	}
	if h3.Resolution != "" && !slices.Contains([]string{"360P", "416P", "480P", "540P", "640P", "720P", "768P", "832P", "928P", "1024P", "1080P"}, h3.Resolution) {
		return errors.New("H3 清晰度无效")
	}
	if h3.AspectRatio != "" && !slices.Contains([]string{"1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"}, h3.AspectRatio) {
		return errors.New("H3 画幅比例无效")
	}
	if !segmented && !selected && (math.IsNaN(h3.Seconds) || math.IsInf(h3.Seconds, 0) || h3.Seconds < 0.2 || h3.Seconds > maxSeconds) {
		return fmt.Errorf("H3 时长超出限制：单次时长须为 0.2～%g 秒（按当前清晰度限制）", h3MaxSeconds(h3.Resolution))
	}
	for _, dimension := range []int{h3.RefineWidth, h3.RefineHeight} {
		if dimension < 0 || dimension > 16384 || dimension%32 != 0 {
			return errors.New("精修宽高应为 0 或不超过 16384 的 32 倍数")
		}
	}
	if (h3.RefineWidth == 0) != (h3.RefineHeight == 0) {
		return errors.New("精修宽高必须同时填写，或同时为 0")
	}
	if h3.Mode != "" && h3.Mode != "image" && h3.Mode != "reference" && h3.Mode != "digital_human" {
		return errors.New("H3 生成模式无效")
	}
	if h3.Mode == "digital_human" && len(input.ReferenceAudios) == 0 {
		return errors.New("数字人模式需要参考音频")
	}
	if h3.RefineMode != "" && h3.RefineMode != "pixel_resize" && h3.RefineMode != "latent_upscale" {
		return errors.New("H3 精修模式无效")
	}
	if math.IsNaN(h3.RefineScale) || math.IsInf(h3.RefineScale, 0) || h3.RefineScale != 0 && (h3.RefineScale < 1 || h3.RefineScale > 4) {
		return errors.New("精修倍数应为 1～4")
	}
	if h3.ContinuityMode != "" && h3.ContinuityMode != "latent_guide" && h3.ContinuityMode != "guide" && h3.ContinuityMode != "soft_av" && h3.ContinuityMode != "hard_av" {
		return errors.New("连续性模式无效")
	}
	if segmented {
		grid := []int{5, 22, 39, 56, 73}
		if h3.ContinuityMode == "soft_av" || h3.ContinuityMode == "hard_av" {
			grid = []int{39, 90, 141}
		}
		if h3.ContextFrames != 0 && !slices.Contains(grid, h3.ContextFrames) {
			return errors.New("上下文帧数与连续性模式不匹配")
		}
		if len(h3.Segments) < 1 || len(h3.Segments) > 30 {
			return errors.New("请设置 1～30 段提示词")
		}
		total := 0.0
		for i, segment := range h3.Segments {
			if err := validateH3SegmentMedia(segment.Prompt, len(input.ReferenceImages), len(input.ReferenceVideos), len(input.ReferenceAudios), h3.Mode == "digital_human"); err != nil {
				return fmt.Errorf("第 %d 段：%w", i+1, err)
			}
			if strings.TrimSpace(segment.Prompt) == "" {
				return fmt.Errorf("第 %d 段需要提示词", i+1)
			}
			if math.IsNaN(segment.Seconds) || math.IsInf(segment.Seconds, 0) || segment.Seconds < 0.2 || segment.Seconds > maxSeconds {
				return fmt.Errorf("H3 时长超出限制：第 %d 段须为 0.2～%g 秒（按当前清晰度限制）", i+1, h3MaxSeconds(h3.Resolution))
			}
			for _, line := range strings.Split(segment.Prompt, "\n") {
				trimmed := strings.TrimSpace(line)
				if len(trimmed) >= 3 && strings.Trim(trimmed, "-") == "" {
					return fmt.Errorf("第 %d 段提示词内不能包含独占一行的 --- 分隔符", i+1)
				}
			}
			if segment.Seed != nil && (*segment.Seed < 0 || *segment.Seed > 4294967295) {
				return fmt.Errorf("第 %d 段种子应为 0～4294967295", i+1)
			}
			total += segment.Seconds
		}
		if !admin && total > 900 {
			return errors.New("分段视频总时长不能超过 900 秒")
		}
	}
	return nil
}

// 返回服务端绑定的 H3 图与运行时字段映射，供配置安装和部署工具使用。
func H3WorkflowEntries() ([]model.WorkflowEntry, error) {
	titles := []string{"H3 · 多参考生视频（优化版）"}
	entries := make([]model.WorkflowEntry, 0, 1)
	for _, title := range titles {
		id := optimizedH3WorkflowID
		data, err := H3APIWorkflows.ReadFile("h3-workflows/" + id)
		if err != nil {
			return nil, err
		}
		var graph map[string]any
		if err = json.Unmarshal(data, &graph); err != nil {
			return nil, err
		}
		fields := make([]model.WorkflowFieldMapping, 0)
		for nodeID, raw := range graph {
			node, _ := raw.(map[string]any)
			inputs, _ := node["inputs"].(map[string]any)
			class, _ := node["class_type"].(string)
			if class == "PrimitiveStringMultiline" && nodeID == "263" {
				fields = append(fields, model.WorkflowFieldMapping{NodeID: nodeID, ClassType: class, FieldName: "value", FieldType: "STRING", Source: "prompt", Required: true})
			}
			if class == "MiniMaxH3Easy" || class == "MiniMaxH3EasySelectedVideoContext" {
				fields = append(fields, model.WorkflowFieldMapping{NodeID: nodeID, ClassType: class, FieldName: "prompt", FieldType: "STRING", Source: "prompt", Required: true})
			}
			if class == "RandomNoise" || class == "MiniMaxH3EasySegmentRender" || class == "MiniMaxH3EasySegmentRefine" {
				name := "seed"
				if class == "RandomNoise" {
					name = "noise_seed"
				}
				if _, ok := inputs[name]; ok {
					fields = append(fields, model.WorkflowFieldMapping{NodeID: nodeID, ClassType: class, FieldName: name, FieldType: "INT", RandomEnabled: true, Min: 0, Max: 4294967295})
				}
			}
		}
		entries = append(entries, model.WorkflowEntry{Provider: "comfyui", Kind: "workflow", WorkflowID: id, Title: title, Capability: "video", Enabled: true, Fields: fields, WorkflowJSON: graph})
	}
	return entries, nil
}

// 显式将内嵌工作流发布到系统 Bridge 渠道并更新公开可选项；启动时不会自动发布。
func InstallH3WorkflowChannel(bridgeID string) (model.Settings, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return model.Settings{}, err
	}
	channel, err := buildH3SystemChannel(bridgeID)
	if err != nil {
		return model.Settings{}, err
	}
	index := channelIndex(settings.Private.Channels, channel.ID)
	if index >= 0 {
		channel = mergeSystemChannel(settings.Private.Channels[index], channel)
	}
	if index < 0 {
		settings.Private.Channels = append(settings.Private.Channels, channel)
	} else {
		settings.Private.Channels[index] = channel
	}
	publishSystemChannel(&settings, channel)
	enabled := true
	settings.Public.ModelChannel.AllowUserRemoteChannel = &enabled
	saved, err := repository.SaveSettings(normalizeSettings(settings), now())
	return hidePrivateAPIKeys(saved), err
}
