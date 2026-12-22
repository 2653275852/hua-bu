// 文件职责：定义 S3/WebDAV 对象存储索引，记录媒体地址、来源复用、尺寸、时长和删除状态。
package model

// StorageObject 是 S3/WebDAV 共用的稳定文件索引；SourceURL/Hash 支持按用户复用归档素材，Direct 标记浏览器直传对象。
type StorageObject struct {
	ID         string `json:"id" gorm:"primaryKey"`
	ProviderID string `json:"providerId" gorm:"index"`
	Bucket     string `json:"bucket"`
	ObjectKey  string `json:"objectKey" gorm:"uniqueIndex"`
	PublicURL  string `json:"publicUrl"`
	SourceURL  string `json:"-" gorm:"type:text"`
	SourceHash string `json:"-" gorm:"size:64;index:idx_storage_owner_source,priority:2"`
	MimeType   string `json:"mimeType"`
	Bytes      int64  `json:"bytes"`
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	MediaDurationMs int64 `json:"mediaDurationMs"`
	SHA256     string `json:"sha256"`
	Direct     bool   `json:"direct"`
	CreatedBy  string `json:"createdBy" gorm:"index;index:idx_storage_owner_source,priority:1"`
	CreatedAt  string `json:"createdAt"`
	DeletedAt  string `json:"deletedAt"`
}
