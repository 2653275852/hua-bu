// 文件职责：校验语音模型能力配置，并在进入队列前统一规范台词、音色、格式、语速和参考音频字段。

package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
)

func speechModelConfig(channel model.ModelChannel, name string) (model.SpeechModelConfig, bool) {
	if config, ok := channel.SpeechModels[name]; ok {
		return config, true
	}
	if !strings.EqualFold(strings.TrimPrefix(strings.ToLower(name), "qwen/"), "qwen3-tts-12hz-1.7b-customvoice") && !strings.EqualFold(name, "qwen3-tts") {
		return model.SpeechModelConfig{}, false
	}
	return model.SpeechModelConfig{Mode: "preset", DefaultVoice: "vivian", Formats: []string{"wav", "mp3", "flac"}, DefaultFormat: "wav", Instructions: true, Speed: &model.SpeechSpeed{Min: 0.25, Max: 4, Default: 1}, MaxInputCharacters: 1000, Voices: []model.SpeechVoice{
		{ID: "vivian", Label: "Vivian · 明亮女声"}, {ID: "serena", Label: "Serena · 温柔女声"},
		{ID: "uncle_fu", Label: "Uncle Fu · 低沉男声"}, {ID: "dylan", Label: "Dylan · 北京男声"}, {ID: "eric", Label: "Eric · 成都男声"},
		{ID: "aiden", Label: "Aiden · 英语男声"}, {ID: "ryan", Label: "Ryan · 英语男声"}, {ID: "ono_anna", Label: "Ono Anna · 日语女声"}, {ID: "sohee", Label: "Sohee · 韩语女声"},
	}}, true
}

func channelSpeechModels(channel model.ModelChannel) map[string]model.SpeechModelConfig {
	configs := make(map[string]model.SpeechModelConfig)
	for _, name := range channel.Models {
		if config, ok := speechModelConfig(channel, name); ok {
			configs[name] = config
		}
	}
	return configs
}

func testConfiguredSpeechModel(channel model.ModelChannel, name string) (string, error) {
	config, _ := speechModelConfig(channel, name)
	if config.Mode == "reference" {
		return "该模型需要参考音频，请在画布连接音频后测试；未提交无参考生成请求。", nil
	}
	body, _ := json.Marshal(map[string]any{"model": name, "input": "你好，这是语音测试。", "instructions": "自然清晰地朗读。"})
	body, err := PrepareSpeechRequest(channel, name, body)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(channel.ParameterTranslation) != "" {
		var values map[string]any
		_ = json.Unmarshal(body, &values)
		values["prompt"], values["audioFormat"] = values["input"], values["response_format"]
		translation, err := NewParameterTranslation(channel, name, values)
		if err != nil {
			return "", err
		}
		if translation != nil {
			result, err := translation.Send(context.Background(), "audio", false, "")
			if err != nil {
				return "", err
			}
			if len(result.TaskIDs) > 0 {
				return "语音测试已提交上游任务，尚未验证最终音频；请在画布生成并查询结果。", nil
			}
			if len(result.Body) == 0 && len(result.URLs) == 0 {
				return "", errors.New("语音测试没有返回音频或结果地址")
			}
			return "语音测试调用成功，已返回音频或结果地址", nil
		}
	}
	request, err := http.NewRequest(http.MethodPost, BuildModelChannelURL(channel, "/audio/speech"), strings.NewReader(string(body)))
	if err != nil {
		return "", err
	}
	SetModelChannelAuthHeader(request, channel)
	request.Header.Set("Content-Type", "application/json")
	client := HTTPClientForChannel(channel)
	response, err := client.Do(request)
	if err != nil {
		return "", errors.New("语音测试失败：上游接口无响应或网络不可达")
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 16<<20))
	if err != nil {
		return "", err
	}
	if response.StatusCode >= 400 {
		return "", readAdminChannelError(data, response.StatusCode, "语音测试失败")
	}
	if !strings.HasPrefix(response.Header.Get("Content-Type"), "audio/") || len(data) == 0 {
		return "", errors.New("语音测试未返回音频文件")
	}
	return "语音测试成功，已收到音频", nil
}

func validateSpeechModelConfig(config model.SpeechModelConfig) error {
	if !slices.Contains([]string{"preset", "design", "reference"}, config.Mode) {
		return errors.New("音频模式必须为 preset、design 或 reference")
	}
	if len(config.Formats) == 0 || !slices.Contains(config.Formats, config.DefaultFormat) {
		return errors.New("请选择支持的默认音频格式")
	}
	for _, format := range config.Formats {
		if !slices.Contains([]string{"wav", "mp3", "flac", "opus", "aac"}, format) {
			return errors.New("音频格式必须为可独立播放的 wav、mp3、flac、opus 或 aac")
		}
	}
	seen, defaultFound := map[string]bool{}, false
	for _, voice := range config.Voices {
		if strings.TrimSpace(voice.ID) == "" || seen[voice.ID] {
			return errors.New("音色 ID 不能为空或重复")
		}
		seen[voice.ID] = true
		defaultFound = defaultFound || voice.ID == config.DefaultVoice
	}
	if config.Mode == "preset" && !defaultFound {
		return errors.New("预置音色模式必须配置音色列表和有效默认音色")
	}
	if config.Mode == "design" && !config.Instructions {
		return errors.New("声音描述模式需要支持声音指令")
	}
	if speed := config.Speed; speed != nil {
		if math.IsNaN(speed.Min) || math.IsNaN(speed.Max) || math.IsNaN(speed.Default) || math.IsInf(speed.Min, 0) || math.IsInf(speed.Max, 0) || math.IsInf(speed.Default, 0) || speed.Min <= 0 || speed.Max < speed.Min || speed.Default < speed.Min || speed.Default > speed.Max {
			return errors.New("语速范围或默认值无效")
		}
	}
	if config.MaxInputCharacters < 0 {
		return errors.New("台词字数上限不能为负数")
	}
	return nil
}

// PrepareSpeechRequest validates before queueing; other protocols retain their existing adapters.
func PrepareSpeechRequest(channel model.ModelChannel, name string, body []byte) ([]byte, error) {
	config, ok := speechModelConfig(channel, name)
	if !ok {
		return body, nil
	}
	if err := validateSpeechModelConfig(config); err != nil {
		return nil, err
	}
	if translated, err := ReadParameterTranslationInput(body); err != nil {
		return nil, err
	} else if translated != nil {
		// 自定义转译也先经过标准语音请求校验，之后再把规范化字段写回转译变量，避免绕过模式约束。
		if translated.Kind != "audio" {
			return nil, errors.New("音频请求的自定传参类型必须为 audio")
		}
		variables := translated.Variables
		if variables == nil {
			return nil, errors.New("缺少音频传参变量")
		}
		request := map[string]any{"input": variables["prompt"], "voice": variables["voice"], "response_format": variables["audioFormat"], "instructions": variables["instructions"]}
		if speed, ok := variables["speed"]; ok {
			request["speed"] = speed
		}
		if audios, ok := variables["audios"].([]any); ok && len(audios) > 0 {
			request["reference_audio"] = audios[0]
		}
		canonical, _ := json.Marshal(request)
		canonical, err = PrepareSpeechRequest(channel, name, canonical)
		if err != nil {
			return nil, err
		}
		var fields map[string]any
		_ = json.Unmarshal(canonical, &fields)
		variables["prompt"], variables["audioFormat"] = fields["input"], fields["response_format"]
		for _, key := range []string{"voice", "instructions", "speed"} {
			if value, present := fields[key]; present {
				variables[key] = value
			} else {
				delete(variables, key)
			}
		}
		if config.Mode != "reference" {
			delete(variables, "audios")
		}
		var envelope map[string]any
		_ = json.Unmarshal(body, &envelope)
		envelope["_parameterTranslation"] = translated
		return json.Marshal(envelope)
	}
	var input map[string]any
	if json.Unmarshal(body, &input) != nil || input == nil {
		return nil, errors.New("音频请求必须为 JSON 对象")
	}
	text, _ := input["input"].(string)
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("请填写实际要朗读的台词，声音描述放在声音指令中")
	}
	if config.MaxInputCharacters > 0 && utf8.RuneCountInString(text) > config.MaxInputCharacters {
		return nil, fmt.Errorf("台词不能超过 %d 个字符，请分段生成", config.MaxInputCharacters)
	}
	input["input"] = text
	if config.Mode != "reference" {
		delete(input, "reference_audio")
	}
	switch config.Mode {
	case "preset":
		voice, _ := input["voice"].(string)
		if voice == "" {
			voice = config.DefaultVoice
		}
		if !slices.ContainsFunc(config.Voices, func(v model.SpeechVoice) bool { return v.ID == voice }) {
			return nil, fmt.Errorf("不支持的音色 %q，请在音频设置中选择当前模型的音色", voice)
		}
		input["voice"] = voice
	case "design":
		delete(input, "voice")
		instructions, _ := input["instructions"].(string)
		if strings.TrimSpace(instructions) == "" {
			return nil, errors.New("请填写声音描述")
		}
	case "reference":
		ref, _ := input["reference_audio"].(string)
		if strings.TrimSpace(ref) == "" {
			return nil, errors.New("当前模型需要参考音频，请连接音频节点")
		}
		delete(input, "voice")
	}
	format, _ := input["response_format"].(string)
	if format == "" {
		format = config.DefaultFormat
	}
	if !slices.Contains(config.Formats, format) {
		return nil, fmt.Errorf("当前模型不支持音频格式 %s", format)
	}
	input["response_format"] = format
	if !config.Instructions {
		delete(input, "instructions")
	}
	if config.Speed == nil {
		delete(input, "speed")
	} else {
		speed, present := input["speed"]
		if !present {
			speed = config.Speed.Default
		}
		value, ok := speed.(float64)
		if !ok || math.IsNaN(value) || math.IsInf(value, 0) || value < config.Speed.Min || value > config.Speed.Max {
			return nil, errors.New("语速超出当前模型支持范围")
		}
		input["speed"] = value
	}
	return json.Marshal(input)
}
