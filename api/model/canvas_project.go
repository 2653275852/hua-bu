// 文件职责：定义画布最新版本和服务端历史快照，支持自动保存去重、revision 冲突保护与软删除。
package model

// CanvasProject 保存最新画布版本；LastSaveID/Hash 用于自动保存去重，HasRevision 表示请求是否携带了服务端版本号。
type CanvasProject struct {
	LastSaveID   string `json:"-" gorm:"size:80"`
	LastSaveHash string `json:"-" gorm:"size:64"`
	UserID       string `json:"userId" gorm:"primaryKey;index:idx_canvas_projects_user_deleted_updated,priority:1"`
	ID           string `json:"id" gorm:"primaryKey"`
	ProjectData  string `json:"projectData" gorm:"type:longtext"`
	Revision     uint64 `json:"serverRevision" gorm:"not null;default:0"`
	HasRevision  bool   `json:"-" gorm:"-"`
	CreatedAt    string `json:"createdAt"`
	UpdatedAt    string `json:"updatedAt" gorm:"index:idx_canvas_projects_user_deleted_updated,priority:3"`
	DeletedAt    string `json:"deletedAt" gorm:"not null;default:'';index:idx_canvas_projects_deleted_at;index:idx_canvas_projects_user_deleted_updated,priority:2"`
}

// 服务器独立保留历史快照，不依赖浏览器历史记录或客户端时钟。
type CanvasProjectRevision struct {
	UserID      string `gorm:"primaryKey"`
	ProjectID   string `gorm:"primaryKey"`
	Revision    uint64 `gorm:"primaryKey"`
	ProjectData string `gorm:"type:longtext"`
	ArchivedAt  string
}
