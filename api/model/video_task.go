// 文件职责：定义视频生成的持久任务，关联客户端与上游任务、调用配置、排队状态及归档媒体。
package model

// VideoTask 贯穿画布排队、上游生成和结果归档全过程，记录客户端任务与供应商任务之间的映射。
type VideoTask struct {
	ID              string `json:"id" gorm:"primaryKey"`
	UserID          string `json:"userId" gorm:"index"`
	UserDisplayName string `json:"userDisplayName"`
	Model           string `json:"model" gorm:"index"`
	ChannelID       string `json:"channelId" gorm:"index"`
	UserChannelID   string `json:"userChannelId" gorm:"index"`
	ChannelName     string `json:"channelName"`
	WorkflowRef     string `json:"workflowRef,omitempty" gorm:"type:text"`
	Source          string `json:"source" gorm:"index"`
	SourceID        string `json:"source_id" gorm:"index"`
	UpstreamTaskID  string `json:"upstreamTaskId" gorm:"index"`
	UpstreamVideoID string `json:"upstreamVideoId" gorm:"index"`
	Status          string `json:"status" gorm:"index:idx_video_tasks_status_created_at,priority:1"`
	Progress        int    `json:"progress"`
	Seconds         string `json:"seconds"`
	Size            string `json:"size"`
	VideoURL        string `json:"videoUrl" gorm:"type:text"`
	ResultSourceURL string `json:"-" gorm:"type:text"`
	StorageKey      string `json:"storageKey"`
	MimeType        string `json:"mimeType"`
	Bytes           int64  `json:"bytes"`
	MediaDurationMs int64  `json:"mediaDurationMs"`
	Error           string `json:"error" gorm:"type:text"`
	ErrorDetail     string `json:"errorDetail" gorm:"type:text"`
	RequestBody     string `json:"requestBody" gorm:"type:text"`
	// 按提交时的自定义映射保存轮询上下文，不向用户接口公开，避免配置细节随任务响应泄漏。
	ParameterTranslationSnapshot string  `json:"-" gorm:"type:text"`
	ResponseBody                 string  `json:"responseBody" gorm:"type:text"`
	LastResponse                 string  `json:"lastResponse" gorm:"type:text"`
	Credits                      float64 `json:"credits" gorm:"type:decimal(20,2)"`
	CreatedAt                    string  `json:"createdAt" gorm:"index;index:idx_video_tasks_status_created_at,priority:2"`
	UpdatedAt                    string  `json:"updatedAt" gorm:"index"`
	StartedAt                    string  `json:"startedAt"`
	CompletedAt                  string  `json:"completedAt"`
	LastPolledAt                 string  `json:"lastPolledAt" gorm:"index"`
}
