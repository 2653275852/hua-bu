// 文件职责：定义登录会话和画布编辑保护记录，用于账号唯一登录及并发保存校验。
package model

// 登录会话与按画布记录的编辑租约用于同步写入校验，独立于后台生成任务的生命周期。
type UserLoginSession struct {
	UserID    string `gorm:"primaryKey;size:191"`
	SessionID string `gorm:"size:64"`
	UpdatedAt string
}

type CanvasEditLease struct {
	UserID     string `gorm:"primaryKey;size:191"`
	ProjectID  string `gorm:"primaryKey;size:191"`
	SessionID  string `gorm:"size:64"`
	EditorID   string `gorm:"size:80"`
	Generation uint64
	ExpiresAt  int64
}
