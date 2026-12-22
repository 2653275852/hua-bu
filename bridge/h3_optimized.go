package main

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

func isOptimizedH3Graph(workflow jsonMap) bool {
	ref, _ := mapValue(workflow["265"])
	upscaler, _ := mapValue(workflow["140"])
	return ref["class_type"] == "MiniMaxH3ReferenceToVideo" && upscaler["class_type"] == "MinimaxH3LatentUpscaler3D"
}

// Adapt only the bundled two-stage graph. Uploaded references retain per-type order.
func applyOptimizedH3Workflow(w, p jsonMap, files map[string]string) error {
	if err := ensureOptimizedH3MysticLora(w); err != nil {
		return err
	}
	h, _ := mapValue(p["h3"])
	if h == nil {
		return fmt.Errorf("缺少 H3 优化版参数")
	}
	if stringValue(h["mode"]) == "digital_human" || p["sourceVideo"] != nil {
		return fmt.Errorf("优化版仅支持多参考生成")
	}
	for _, raw := range sliceValue(h["segments"]) {
		s, _ := mapValue(raw)
		if strings.TrimSpace(stringValue(s["prompt"])) != "" {
			return fmt.Errorf("请将旧分段提示词整理为一条提示词")
		}
	}
	inputs := func(id string) (jsonMap, error) {
		n, ok := mapValue(w[id])
		if !ok {
			return nil, fmt.Errorf("优化版缺少节点 %s", id)
		}
		i, ok := mapValue(n["inputs"])
		if !ok {
			return nil, fmt.Errorf("节点 %s 缺少 inputs", id)
		}
		return i, nil
	}
	ref, err := inputs("265")
	if err != nil {
		return err
	}
	prompt, err := inputs("263")
	if err != nil {
		return err
	}
	prompt["value"] = h3PromptText(stringValue(prompt["value"]))
	if strings.TrimSpace(stringValue(prompt["value"])) == "" {
		return fmt.Errorf("缺少视频提示词")
	}
	for key := range ref {
		for _, prefix := range []string{"ref_images", "ref_videos", "ref_video_audios", "ref_audios"} {
			if key == prefix || strings.HasPrefix(key, prefix+".") {
				delete(ref, key)
			}
		}
	}
	for _, id := range []string{"49", "50", "51"} {
		delete(w, id)
	}
	for _, kind := range []string{"image", "video", "audio"} {
		group := map[string]string{"image": "referenceImages", "video": "referenceVideos", "audio": "referenceAudios"}[kind]
		items := sliceValue(p[group])
		limit := 3
		if kind == "image" {
			limit = 9
		}
		if len(items) > limit {
			return fmt.Errorf("%s 超过素材数量上限", kind)
		}
		for index, raw := range items {
			item, _ := mapValue(raw)
			filename := files[stringValue(item["id"])]
			if filename == "" {
				return fmt.Errorf("%s 素材未上传", kind)
			}
			id := fmt.Sprintf("h3_ref_%s_%d", kind, index)
			if _, ok := w[id]; ok {
				return fmt.Errorf("素材节点冲突 %s", id)
			}
			class, field, key, port := "LoadImage", "image", "ref_images", "ref_image_"
			slot := 0
			if kind == "audio" {
				class, field, key, port = "LoadAudio", "audio", "ref_audios", "ref_audio_"
			}
			if kind == "video" {
				class, field, key, port = "LoadVideo", "file", "ref_videos", "ref_video_"
			}
			w[id] = jsonMap{"class_type": class, "inputs": jsonMap{field: filename}}
			if kind == "video" {
				components := id + "_components"
				if _, ok := w[components]; ok {
					return fmt.Errorf("节点冲突 %s", components)
				}
				w[components] = jsonMap{"class_type": "GetVideoComponents", "inputs": jsonMap{"video": []any{id, 0}}}
				id = components
				ref[fmt.Sprintf("ref_video_audios.ref_video_audio_%d", index)] = []any{id, 1}
			}
			ref[key+"."+port+strconv.Itoa(index)] = []any{id, slot}
		}
	}
	aspect := stringValue(h["aspectRatio"])
	if aspect == "" {
		aspect = "16:9"
	}
	ratios := map[string]string{"1:1": "Square", "2:3": "Portrait Photo", "3:2": "Photo", "3:4": "Portrait Standard", "4:3": "Standard", "9:16": "Portrait Widescreen", "16:9": "Widescreen", "21:9": "Ultrawide"}
	label, ok := ratios[aspect]
	if !ok {
		return fmt.Errorf("画幅比例无效")
	}
	mp := numberValue(h["megapixels"])
	if mp == 0 {
		res := stringValue(h["resolution"])
		if res == "" {
			res = "832P"
		}
		height, e := strconv.ParseFloat(strings.TrimSuffix(res, "P"), 64)
		if e != nil {
			return fmt.Errorf("清晰度无效")
		}
		parts := strings.Split(aspect, ":")
		a, _ := strconv.ParseFloat(parts[0], 64)
		b, _ := strconv.ParseFloat(parts[1], 64)
		mp = math.Pow(height/1.5, 2) * math.Max(a/b, b/a) / 1048576
	}
	if math.IsNaN(mp) || math.IsInf(mp, 0) || mp < 0.1 || mp > 1 {
		return fmt.Errorf("基础面积须为 0.1～1.0MP")
	}
	seconds := numberValue(h["seconds"])
	limit := optimizedH3MaxSeconds(mp)
	if math.IsNaN(seconds) || math.IsInf(seconds, 0) || seconds < 0.2 || seconds > limit {
		return fmt.Errorf("时长超出当前清晰度限制：当前 %gMP 最长 %g 秒，请设置为 0.2～%g 秒", mp, limit, limit)
	}
	resolution, err := inputs("252")
	if err != nil {
		return err
	}
	resolution["aspect_ratio"] = aspect + " (" + label + ")"
	resolution["megapixels"] = mp
	duration, err := inputs("259")
	if err != nil {
		return err
	}
	duration["value"] = seconds
	scale, err := inputs("283")
	if err != nil {
		return err
	}
	scale["value"] = 1.5
	nonce, err := h3RandomSeed()
	if err != nil {
		return err
	}
	for _, raw := range w {
		n, _ := mapValue(raw)
		if n["class_type"] == "VHS_VideoCombine" {
			i, _ := mapValue(n["inputs"])
			i["filename_prefix"] = fmt.Sprintf("video/InfiniteCanvasH3_%08x", nonce)
		}
	}
	return nil
}

// Keep these inclusive area thresholds aligned with the canvas h3MaxSeconds and
// the API validateOptimizedH3Input limits (24GB CUDA13 tested configurations).
func optimizedH3MaxSeconds(megapixels float64) float64 {
	if megapixels > 0.8 {
		return 10
	}
	if megapixels > 0.5 {
		return 14
	}
	if megapixels > 0.2 {
		return 20
	}
	return 40
}

// The deployed optimized H3 workflow uses Mystic to improve human texture.
// Apply at the execution boundary as API settings can still contain an old graph.
// Keep this narrowly scoped to the known optimized model path; never stack twice.
func ensureOptimizedH3MysticLora(w jsonMap) error {
	const filename = "MysticXXX_MMH3-V1.safetensors"
	turbo, ok := mapValue(w["53"])
	if !ok || stringValue(turbo["class_type"]) != "LoraLoaderModelOnly" {
		return fmt.Errorf("H3优化版缺少已知的Turbo LoRA节点53，未修改模型链路")
	}
	ti, ok := mapValue(turbo["inputs"])
	if !ok || stringValue(ti["lora_name"]) != "minimax_h3_turbo_v4_step600_ema_pruned_comfyui.safetensors" {
		return fmt.Errorf("H3优化版Turbo模型与预期不一致，未修改模型链路")
	}
	patch, ok := mapValue(w["58"])
	if !ok || stringValue(patch["class_type"]) != "MiniMaxH3MemoryEfficientSageAttentionPatch" {
		return fmt.Errorf("H3优化版模型节点58与预期不一致，未修改模型链路")
	}
	link := sliceValue(ti["model"])
	if len(link) != 2 || (stringValue(link[0]) != "58" && stringValue(link[0]) != "128") || numberValue(link[1]) != 0 {
		return fmt.Errorf("H3优化版Turbo输入链路与预期不一致，未叠加额外LoRA")
	}
	if existing, present := w["128"]; present {
		node, valid := mapValue(existing)
		inputs, validInputs := mapValue(node["inputs"])
		upstream := sliceValue(inputs["model"])
		if !valid || !validInputs || stringValue(node["class_type"]) != "LoraLoaderModelOnly" || stringValue(inputs["lora_name"]) != filename || len(upstream) != 2 || stringValue(upstream[0]) != "58" || numberValue(upstream[1]) != 0 {
			return fmt.Errorf("H3优化版节点128已被其他模型占用，未覆盖该节点")
		}
		inputs["strength_model"] = 0.5
	} else {
		w["128"] = jsonMap{"class_type": "LoraLoaderModelOnly", "inputs": jsonMap{"model": []any{"58", 0}, "lora_name": filename, "strength_model": 0.5}, "_meta": jsonMap{"title": "Mystic 人物质感改善 · 0.5"}}
	}
	ti["model"] = []any{"128", 0}
	return nil
}
