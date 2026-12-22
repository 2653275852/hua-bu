// 文件职责：定义成片合成的镜头/音轨计划快照和异步合成任务结果。
package model

// CompositionClip 描述成片中的一个视频片段及其源区间、字幕和音量设置。
type CompositionClip struct {
	NodeID   string  `json:"nodeId"`
	URL      string  `json:"url"`
	Text     string  `json:"text"`
	Subtitle bool    `json:"subtitle"`
	Start    float64 `json:"start"`
	End      float64 `json:"end"`
	Volume   float64 `json:"volume"`
}

type CompositionAudio struct {
	NodeID string  `json:"nodeId"`
	URL    string  `json:"url"`
	Text   string  `json:"text"`
	Start  float64 `json:"start"`
	End    float64 `json:"end"`
	Offset float64 `json:"offset"`
	Volume float64 `json:"volume"`
}

// CompositionPlan 是提交时固定的渲染快照，合成过程不会反向改写画布项目。
type CompositionPlan struct {
	Clips         []CompositionClip  `json:"clips"`
	Audio         []CompositionAudio `json:"audio"`
	AspectRatio   string             `json:"aspectRatio"`
	Resolution    string             `json:"resolution"`
	BurnSubtitles bool               `json:"burnSubtitles"`
	SubtitleSize  string             `json:"subtitleSize"`
}

// CompositionTask 跟踪异步合成状态，并保存对应计划快照与归档后的成片地址。
type CompositionTask struct {
	ID              string  `json:"id" gorm:"primaryKey;size:80"`
	UserID          string  `json:"-" gorm:"index:idx_composition_owner_node,priority:1"`
	SourceID        string  `json:"sourceId" gorm:"index:idx_composition_owner_node,priority:2"`
	NodeID          string  `json:"nodeId" gorm:"index:idx_composition_owner_node,priority:3"`
	Status          string  `json:"status" gorm:"index"`
	Progress        int     `json:"progress"`
	Stage           string  `json:"stage"`
	PlanJSON        string  `json:"-" gorm:"type:longtext"`
	URL             string  `json:"url" gorm:"type:text"`
	StorageKey      string  `json:"storageKey"`
	MimeType        string  `json:"mimeType"`
	Bytes           int64   `json:"bytes"`
	DurationSeconds float64 `json:"durationSeconds"`
	Error           string  `json:"error" gorm:"type:text"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt"`
	CompletedAt     string  `json:"completedAt"`
}
