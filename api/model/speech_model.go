// 文件职责：定义语音模型的模式、音色、格式、指令和语速能力，供管理端与前端共享配置。
package model

// SpeechModelConfig 描述语音模型支持的输入模式和控件能力，前端据此渲染而不依赖模型名称分支。
type SpeechModelConfig struct {
	Mode               string        `json:"mode"`
	Voices             []SpeechVoice `json:"voices,omitempty"`
	DefaultVoice       string        `json:"defaultVoice,omitempty"`
	Formats            []string      `json:"formats"`
	DefaultFormat      string        `json:"defaultFormat"`
	Instructions       bool          `json:"instructions"`
	Speed              *SpeechSpeed  `json:"speed,omitempty"`
	MaxInputCharacters int           `json:"maxInputCharacters,omitempty"`
}

type SpeechVoice struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

type SpeechSpeed struct {
	Min     float64 `json:"min"`
	Max     float64 `json:"max"`
	Default float64 `json:"default"`
}
