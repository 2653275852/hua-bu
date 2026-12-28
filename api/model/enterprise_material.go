package model

// EnterpriseMaterial 是管理员上传到企业素材库的素材。个人生成内容不使用此模型或其 API。
type EnterpriseMaterial struct {
	ID                   string    `json:"id" gorm:"primaryKey"`
	Title                string    `json:"title" gorm:"type:text"`
	Type                 AssetType `json:"type" gorm:"index"`
	Source               string    `json:"source" gorm:"index;default:enterprise_upload"`
	URL                  string    `json:"url" gorm:"type:text"`
	StorageKey           string    `json:"storageKey"`
	MimeType             string    `json:"mimeType"`
	Bytes                int64     `json:"bytes"`
	CoverURL             string    `json:"coverUrl" gorm:"type:text"`
	Description          string    `json:"description" gorm:"type:text"`
	Tags                 []string  `json:"tags" gorm:"serializer:json"`
	Category             string    `json:"category"`
	AnalysisStatus       string    `json:"analysisStatus" gorm:"index;default:pending"`
	AnalysisError        string    `json:"analysisError,omitempty" gorm:"type:text"`
	SuggestedDescription string    `json:"suggestedDescription,omitempty" gorm:"type:text"`
	SuggestedTags        []string  `json:"suggestedTags" gorm:"serializer:json"`
	SuggestedCategory    string    `json:"suggestedCategory,omitempty"`
	AnalysisModel        string    `json:"analysisModel,omitempty"`
	AnalysisChannelID    string    `json:"analysisChannelId,omitempty"`
	CreatedAt            string    `json:"createdAt" gorm:"index"`
	UpdatedAt            string    `json:"updatedAt"`
}

type EnterpriseMaterialList struct {
	Items      []EnterpriseMaterial `json:"items"`
	Tags       []string             `json:"tags"`
	Categories []string             `json:"categories"`
	Total      int                  `json:"total"`
}
