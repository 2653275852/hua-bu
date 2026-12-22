// 文件职责：定义跨图片、音频、视频共用的持久化队列载荷、租约状态和数据库锁。
package model

import "encoding/json"

// GenerationPayload 保存 worker 重放上游请求所需的路由信息和原始请求体，不作为用户可见任务结果。
type GenerationPayload struct {
	Endpoint      string          `json:"endpoint"`
	ContentType   string          `json:"contentType"`
	Body          []byte          `json:"body"`
	ChannelID     string          `json:"channelId"`
	UserChannelID string          `json:"userChannelId"`
	Metadata      json.RawMessage `json:"metadata,omitempty"`
}

// GenerationJob 保存图片、音频和视频共用的持久队列状态；用户可见结果仍以各自业务任务表为准。
type GenerationJob struct {
	ID                 string `json:"id" gorm:"primaryKey"`
	Kind               string `json:"kind" gorm:"index:idx_generation_jobs_status_available,priority:3"`
	TaskID             string `json:"taskId" gorm:"uniqueIndex"`
	UserID             string `json:"userId" gorm:"index"`
	ModelID            string `json:"modelId" gorm:"index"`
	ModelConcurrency   int `json:"modelConcurrency"`
	ChannelKey         string `json:"channelKey" gorm:"index"`
	ChannelConcurrency int    `json:"channelConcurrency"`
	Status             string `json:"status" gorm:"index:idx_generation_jobs_status_available,priority:1"`
	Payload            []byte `json:"-"`
	Attempts           int    `json:"attempts"`
	MaxAttempts        int    `json:"maxAttempts"`
	AvailableAt        string `json:"availableAt" gorm:"index:idx_generation_jobs_status_available,priority:2"`
	LeaseUntil         string `json:"leaseUntil" gorm:"index"`
	WorkerID           string `json:"workerId"`
	LastError          string `json:"lastError" gorm:"type:text"`
	CreatedAt          string `json:"createdAt" gorm:"index"`
	UpdatedAt          string `json:"updatedAt"`
	StartedAt          string `json:"startedAt"`
	CompletedAt        string `json:"completedAt"`
}

// GenerationQueueLock 用数据库锁协调多个 API 实例同时领取任务。
type GenerationQueueLock struct {
	ID        string `gorm:"primaryKey"`
	UpdatedAt string
}
