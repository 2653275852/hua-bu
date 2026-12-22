package main

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

func isH3WorkflowGraph(workflow jsonMap) bool {
	if isOptimizedH3Graph(workflow) {
		return true
	}
	for _, raw := range workflow {
		node, _ := mapValue(raw)
		switch stringValue(node["class_type"]) {
		case "MiniMaxH3Easy", "MiniMaxH3EasySelectedVideoContext", "MiniMaxH3EasyContextSegments":
			return true
		}
	}
	return false
}

// H3 owns its dynamic media and segments; generic discovery would create fixed slots.
func discoverH3WorkflowFields(workflow jsonMap) []any {
	fields := []any{}
	if isOptimizedH3Graph(workflow) {
		return []any{jsonMap{"nodeId": "263", "classType": "PrimitiveStringMultiline", "fieldName": "value", "fieldType": "STRING", "source": "prompt", "required": true}, jsonMap{"nodeId": "256", "classType": "RandomNoise", "fieldName": "noise_seed", "fieldType": "INT", "randomEnabled": true, "min": 0, "max": 4294967295}}
	}
	for _, id := range sortedNodeIDs(workflow) {
		node, _ := mapValue(workflow[id])
		class := stringValue(node["class_type"])
		inputs, _ := mapValue(node["inputs"])
		if class == "MiniMaxH3Easy" || class == "MiniMaxH3EasySelectedVideoContext" {
			fields = append(fields, jsonMap{"nodeId": id, "classType": class, "fieldName": "prompt", "fieldType": "STRING", "source": "prompt", "required": true})
		}
		name := "seed"
		if class == "RandomNoise" {
			name = "noise_seed"
		}
		if class == "RandomNoise" || class == "MiniMaxH3EasySegmentRender" || class == "MiniMaxH3EasySegmentRefine" {
			if _, ok := inputs[name]; ok {
				fields = append(fields, jsonMap{"nodeId": id, "classType": class, "fieldName": name, "fieldType": "INT", "randomEnabled": true, "min": 0, "max": 4294967295})
			}
		}
	}
	return fields
}

// Exported workflow labels predate the server node's machine-value enums.
func normalizeH3Graph(workflow jsonMap) {
	aliases := map[string]string{"图生或首尾帧": "image", "参考生视频": "reference", "数字人": "digital_human", "整段视频": "whole_video", "Motion Context": "latent_guide", "首帧优先": "first", "尾帧优先": "last", "匹配生成分辨率": "match", "1K 面积（约1MP）": "1k", "按文件名": "filename", "按序号": "index", "通用": "none", "整体优化": "whole_sequence", "Pixel Resize": "pixel_resize", "Standard": "whole_segment"}
	for _, raw := range workflow {
		node, _ := mapValue(raw)
		class := stringValue(node["class_type"])
		if !strings.HasPrefix(class, "MiniMaxH3Easy") {
			continue
		}
		inputs, _ := mapValue(node["inputs"])
		for _, key := range []string{"mode", "segment_mode", "continuity_mode", "keyframe_role", "ref_image_size", "reference_mention_mode", "prompt_optimizer_scene_guide", "context_prompt_optimizer_mode", "refine_mode", "refine_execution"} {
			if text, ok := inputs[key].(string); ok {
				if mapped, exists := aliases[text]; exists {
					inputs[key] = mapped
				}
			}
		}
		if class == "MiniMaxH3EasySelectedVideoContext" {
			if _, exists := inputs["prompt_optimizer_settings"]; !exists {
				inputs["prompt_optimizer_settings"] = false
			}
		}
		if class == "MiniMaxH3EasySegmentSampleSetup" && inputs["sampling_plan"] == nil {
			delete(inputs, "sampling_plan")
		}
	}
}

func h3RandomSeed() (uint32, error) {
	var data [4]byte
	if _, err := rand.Read(data[:]); err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint32(data[:]), nil
}

var h3MediaMention = regexp.MustCompile(`@?(图片|视频|音频)\s*([1-9][0-9]*)`)

func h3PromptText(prompt string) string {
	return h3MediaMention.ReplaceAllStringFunc(prompt, func(value string) string {
		parts := h3MediaMention.FindStringSubmatch(value)
		return "<" + map[string]string{"图片": "Picture", "视频": "Video", "音频": "Audio"}[parts[1]] + " " + parts[2] + ">"
	})
}

func applyH3Workflow(workflow, payload jsonMap, files map[string]string) error {
	if isOptimizedH3Graph(workflow) {
		return applyOptimizedH3Workflow(workflow, payload, files)
	}
	if !isH3WorkflowGraph(workflow) {
		return nil
	}
	normalizeH3Graph(workflow)
	outputNonce, err := h3RandomSeed()
	if err != nil {
		return err
	}
	for _, raw := range workflow {
		node, _ := mapValue(raw)
		if stringValue(node["class_type"]) != "SaveVideo" {
			continue
		}
		inputs, _ := mapValue(node["inputs"])
		prefix := strings.TrimRight(stringValue(inputs["filename_prefix"]), "/_")
		if prefix == "" {
			prefix = "video/InfiniteCanvasH3"
		}
		inputs["filename_prefix"] = fmt.Sprintf("%s_%08x", prefix, outputNonce)
	}
	h3, _ := mapValue(payload["h3"])
	state := jsonMap{"images": []any{}, "videos": []any{}, "audios": []any{}}
	index := 0
	easyID := ""
	for id, raw := range workflow {
		node, _ := mapValue(raw)
		if stringValue(node["class_type"]) == "MiniMaxH3Easy" {
			easyID = id
		}
	}
	var easyInputs jsonMap
	if easyID != "" {
		node, _ := mapValue(workflow[easyID])
		easyInputs, _ = mapValue(node["inputs"])
		for key := range easyInputs {
			if strings.HasPrefix(key, "media_") {
				delete(easyInputs, key)
			}
		}
	}
	for _, kind := range []string{"image", "video", "audio"} {
		group := map[string]string{"image": "referenceImages", "video": "referenceVideos", "audio": "referenceAudios"}[kind]
		for _, raw := range sliceValue(payload[group]) {
			item, _ := mapValue(raw)
			filename := files[stringValue(item["id"])]
			if filename == "" {
				return fmt.Errorf("H3 %s 素材未上传", kind)
			}
			plural := kind + "s"
			state[plural] = append(sliceValue(state[plural]), jsonMap{"filename": filename})
			if easyInputs != nil {
				index++
				id := "h3_media_" + strconv.Itoa(index)
				class, field := "LoadImage", "image"
				if kind == "video" {
					class, field = "LoadVideo", "file"
				}
				if kind == "audio" {
					class, field = "LoadAudio", "audio"
				}
				if _, exists := workflow[id]; exists {
					return fmt.Errorf("动态素材节点冲突：%s", id)
				}
				workflow[id] = jsonMap{"class_type": class, "inputs": jsonMap{field: filename}}
				easyInputs["media_"+strconv.Itoa(index)] = []any{id, 0}
				easyInputs["media_type_"+strconv.Itoa(index)] = kind
			}
		}
	}
	segments := sliceValue(h3["segments"])
	segmented := false
	for _, raw := range workflow {
		node, _ := mapValue(raw)
		segmented = segmented || stringValue(node["class_type"]) == "MiniMaxH3EasyContextSegments"
	}
	if !segmented {
		segments = nil
	}
	prompts, durations, seeds := []string{}, []string{}, []uint32{}
	total := 0.0
	for i, raw := range segments {
		segment, _ := mapValue(raw)
		seconds := numberValue(segment["seconds"])
		prompt := stringValue(segment["prompt"])
		if prompt == "" || seconds < 0.2 || seconds > 30 {
			return fmt.Errorf("第 %d 段提示词或时长无效", i+1)
		}
		seed, err := h3RandomSeed()
		if err != nil {
			return err
		}
		if segment["seed"] != nil {
			seed = uint32(numberValue(segment["seed"]))
		}
		prompts = append(prompts, h3PromptText(prompt))
		durations = append(durations, strconv.FormatFloat(seconds, 'f', -1, 64))
		seeds = append(seeds, seed)
		total += seconds
	}
	for _, raw := range workflow {
		node, _ := mapValue(raw)
		inputs, _ := mapValue(node["inputs"])
		class := stringValue(node["class_type"])
		if class == "MiniMaxH3Easy" || class == "MiniMaxH3EasyContextSegments" {
			if value := stringValue(h3["resolution"]); value != "" {
				inputs["resolution"] = value
			}
			if value := stringValue(h3["aspectRatio"]); value != "" {
				inputs["aspect_ratio"] = value
			}
			if class == "MiniMaxH3Easy" {
				if value := numberValue(h3["seconds"]); value >= 0.2 && value <= 30 {
					inputs["seconds"] = value
				}
			}
		}
		switch class {
		case "MiniMaxH3EasyMediaLoader":
			encoded, err := json.Marshal(state)
			if err != nil {
				return err
			}
			inputs["media_state"] = string(encoded)
		case "MiniMaxH3Easy", "MiniMaxH3EasySelectedVideoContext":
			inputs["prompt"] = h3PromptText(stringValue(inputs["prompt"]))
			mode := stringValue(h3["mode"])
			if mode != "" {
				inputs["mode"] = mode
			}
			if role := stringValue(h3["keyframeRole"]); role == "first" || role == "last" {
				inputs["keyframe_role"] = role
			}
			inputs["reference_mention_mode"] = "index"
			if class == "MiniMaxH3EasySelectedVideoContext" {
				filename := files["sourceVideo"]
				if filename == "" {
					return fmt.Errorf("工作流 2 缺少源视频")
				}
				link := sliceValue(inputs["selected_video"])
				if len(link) != 2 {
					return fmt.Errorf("源视频节点连接无效")
				}
				source, _ := mapValue(workflow[stringValue(link[0])])
				sourceInputs, _ := mapValue(source["inputs"])
				sourceInputs["file"] = filename
			}
		case "MiniMaxH3EasyContextSegments":
			if len(segments) == 0 {
				return fmt.Errorf("请设置分段提示词和时长")
			}
			inputs["prompt"] = strings.Join(prompts, "\n---\n")
			inputs["segment_seconds"] = strings.Join(durations, ",")
			inputs["seconds"] = total
			if value := stringValue(h3["continuityMode"]); value != "" {
				inputs["continuity_mode"] = value
			}
			frames := int(numberValue(h3["contextFrames"]))
			if frames == 0 {
				frames = 22
				if mode := stringValue(inputs["continuity_mode"]); mode == "soft_av" || mode == "hard_av" {
					frames = 39
				}
			}
			inputs["context_length"] = frames
			if stringValue(h3["mode"]) == "digital_human" {
				inputs["audio_mode"] = "digital_human"
			} else {
				inputs["audio_mode"] = "generated"
			}
		case "MiniMaxH3EasySegmentRefine":
			if value := stringValue(h3["refineMode"]); value != "" {
				inputs["refine_mode"] = value
			}
			if scale := numberValue(h3["refineScale"]); scale >= 1 && scale <= 4 {
				inputs["latent_upscale_scale"] = scale
			}
			if stringValue(h3["refineMode"]) == "pixel_resize" {
				inputs["target_width"] = int(numberValue(h3["refineWidth"]))
				inputs["target_height"] = int(numberValue(h3["refineHeight"]))
			}
			if len(seeds) > 0 {
				values := []string{}
				for _, seed := range seeds {
					values = append(values, strconv.FormatUint(uint64(seed), 10))
				}
				inputs["segment_seeds"] = strings.Join(values, ",")
			}
		case "MiniMaxH3EasySegmentRender":
			if len(seeds) > 0 {
				values := []string{}
				for _, seed := range seeds {
					values = append(values, strconv.FormatUint(uint64(seed), 10))
				}
				inputs["segment_seeds"] = strings.Join(values, ",")
			}
		}
	}
	setupID, collectID := "", ""
	for id, raw := range workflow {
		node, _ := mapValue(raw)
		switch stringValue(node["class_type"]) {
		case "MiniMaxH3EasySegmentSampleSetup":
			setupID = id
		case "MiniMaxH3EasySegmentCollect":
			collectID = id
		}
	}
	if setupID != "" && collectID != "" {
		for id, raw := range workflow {
			node, _ := mapValue(raw)
			if stringValue(node["class_type"]) == "MiniMaxH3EasySegmentStep" {
				delete(workflow, id)
			}
		}
		previous := ""
		for i := range segments {
			id := "h3_step_" + strconv.Itoa(i+1)
			inputs := jsonMap{"seed": seeds[i], "prompt_override": prompts[i]}
			if previous == "" {
				inputs["sample_setup"] = []any{setupID, 0}
			} else {
				inputs["previous_segment"] = []any{previous, 0}
			}
			workflow[id] = jsonMap{"class_type": "MiniMaxH3EasySegmentStep", "inputs": inputs}
			previous = id
		}
		collect, _ := mapValue(workflow[collectID])
		inputs, _ := mapValue(collect["inputs"])
		inputs["final_segment"] = []any{previous, 0}
	}
	return nil
}
