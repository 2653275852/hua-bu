// 文件职责：定义画布音频任务的持久化字段，覆盖生成/转换状态、队列信息、归档媒体和播放时长。
package model

// CanvasAudioTask 保存画布音频生成或音色转换的异步状态，以及归档后的媒体地址和失败诊断。
type CanvasAudioTask struct {
	ID              string  `json:"id" gorm:"primaryKey"`
	UserID          string  `json:"userId" gorm:"index:idx_canvas_audio_tasks_user_source_node,priority:1"`
	UserDisplayName string  `json:"userDisplayName"`
	Source          string  `json:"source" gorm:"index:idx_canvas_audio_tasks_user_source_node,priority:2"`
	SourceID        string  `json:"sourceId" gorm:"index:idx_canvas_audio_tasks_user_source_node,priority:3"`
	NodeID          string  `json:"nodeId" gorm:"index:idx_canvas_audio_tasks_user_source_node,priority:4"`
	Model           string  `json:"model"`
	ChannelID       string  `json:"channelId"`
	UserChannelID   string  `json:"userChannelId"`
	ChannelName     string  `json:"channelName"`
	WorkflowRef     string  `json:"workflowRef,omitempty" gorm:"type:text"`
	Credits         float64 `json:"credits,omitempty" gorm:"type:decimal(20,2)"`
	Status          string  `json:"status"`
	Progress        int     `json:"progress"`
	Prompt          string  `json:"prompt" gorm:"type:text"`
	Endpoint        string  `json:"endpoint"`
	ContentType     string  `json:"contentType"`
	RequestBody     string  `json:"requestBody" gorm:"type:text"`
	ResponseBody    string  `json:"responseBody" gorm:"type:text"`
	Error           string  `json:"error" gorm:"type:text"`
	ErrorDetail     string  `json:"errorDetail" gorm:"type:text"`
	AudioURL        string  `json:"audioUrl" gorm:"type:longtext"`
	StorageKey      string  `json:"storageKey"`
	MimeType        string  `json:"mimeType"`
	Bytes           int64   `json:"bytes"`
	MediaDurationMs int64   `json:"mediaDurationMs"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt"`
	StartedAt       string  `json:"startedAt"`
	CompletedAt     string  `json:"completedAt"`
}
