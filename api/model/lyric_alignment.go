// 文件职责：定义音频唱词对齐任务及其输入、逐句时间结果和异步状态。
package model

// LyricAlignmentTask 保存从音频实测得到的逐句时间，不以歌词字数估算时间点。
type LyricAlignmentTask struct {
	ID             string `json:"id" gorm:"primaryKey;size:80"`
	UserID         string `json:"-" gorm:"index:idx_lyric_owner_hash,priority:1"`
	SourceObjectID string `json:"-" gorm:"size:191;index"`
	ResultObjectID string `json:"-" gorm:"size:191;index"`
	InputHash      string `json:"-" gorm:"size:64;index:idx_lyric_owner_hash,priority:2"`
	InputJSON      string `json:"-" gorm:"type:longtext"`
	ResultJSON     string `json:"-" gorm:"type:longtext"`
	Status         string `json:"status" gorm:"size:24;index"`
	Error          string `json:"error,omitempty" gorm:"type:text"`
	CreatedAt      string `json:"createdAt" gorm:"size:40"`
	UpdatedAt      string `json:"updatedAt" gorm:"size:40"`
}
