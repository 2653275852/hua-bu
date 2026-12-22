// 文件职责：定义图片和视频生成历史快照的数据库结构及软删除字段。
package model

// VideoGenerationLog 保存按用户隔离的视频生成历史快照；删除先写入 DeletedAt，再由后台清理过期记录。
type VideoGenerationLog struct {
	ID          string `json:"id" gorm:"primaryKey"`
	UserID      string `json:"userId" gorm:"index;index:idx_video_generation_logs_user_deleted_created,priority:1"`
	TaskID      string `json:"taskId" gorm:"index"`
	VideoID     string `json:"videoId" gorm:"index"`
	Status      string `json:"status" gorm:"index"`
	PayloadJSON string `json:"payloadJson" gorm:"type:text"`
	CreatedAt   string `json:"createdAt" gorm:"index;index:idx_video_generation_logs_user_deleted_created,priority:3"`
	UpdatedAt   string `json:"updatedAt" gorm:"index"`
	DeletedAt   string `json:"deletedAt" gorm:"index;index:idx_video_generation_logs_user_deleted_created,priority:2"`
}

// ImageGenerationLog 保存按用户隔离的图片生成历史快照，并使用软删除标记处理用户清理操作。
type ImageGenerationLog struct {
	ID          string `json:"id" gorm:"primaryKey"`
	UserID      string `json:"userId" gorm:"index;index:idx_image_generation_logs_user_deleted_created,priority:1"`
	TaskID      string `json:"taskId" gorm:"index"`
	ImageID     string `json:"imageId" gorm:"index"`
	Status      string `json:"status" gorm:"index"`
	PayloadJSON string `json:"payloadJson" gorm:"type:text"`
	CreatedAt   string `json:"createdAt" gorm:"index;index:idx_image_generation_logs_user_deleted_created,priority:3"`
	UpdatedAt   string `json:"updatedAt" gorm:"index"`
	DeletedAt   string `json:"deletedAt" gorm:"index;index:idx_image_generation_logs_user_deleted_created,priority:2"`
}
