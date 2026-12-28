// 文件职责：定义素材库的素材类型、单项记录和分页筛选结果。
package model

type AssetType string

const (
	AssetTypeText  AssetType = "text"
	AssetTypeImage AssetType = "image"
	AssetTypeVideo AssetType = "video"
)

// Asset 表示素材库中的文字内容或图片引用；CoverURL 用于列表预览，不替代图片原地址 URL。
type Asset struct {
	ID          string    `json:"id" gorm:"primaryKey"`
	Title       string    `json:"title" gorm:"type:text"`
	Type        AssetType `json:"type"`
	CoverURL    string    `json:"coverUrl"`
	Tags        []string  `json:"tags" gorm:"serializer:json"`
	Category    string    `json:"category"`
	Description string    `json:"description" gorm:"type:text"`
	Content     string    `json:"content,omitempty" gorm:"type:text"`
	URL         string    `json:"url,omitempty"`
	CreatedAt   string    `json:"createdAt"`
	UpdatedAt   string    `json:"updatedAt"`
}

// AssetList 同时返回分页素材、筛选标签/分类和总数，供素材库一次渲染列表与筛选器。
type AssetList struct {
	Items      []Asset  `json:"items"`
	Tags       []string `json:"tags"`
	Categories []string `json:"categories"`
	Total      int      `json:"total"`
}
