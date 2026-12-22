// 文件职责：定义 ComfyUI Bridge 注册信息和持久化请求队列，包含能力、租约、检查点与清理状态。
package model

import "time"

// ComfyBridge 登记本地执行端及其运行能力；TokenHash 只保存凭证摘要，不向 API 响应公开明文令牌。
type ComfyBridge struct {
	ID               string     `json:"id" gorm:"primaryKey;size:64"`
	OwnerScope       string     `json:"ownerScope" gorm:"index:idx_comfy_bridges_owner,priority:1;size:16"`
	OwnerID          string     `json:"ownerId" gorm:"index:idx_comfy_bridges_owner,priority:2;size:64"`
	Name             string     `json:"name" gorm:"size:80"`
	TokenHash        string     `json:"-" gorm:"uniqueIndex;size:64"`
	Enabled          bool       `json:"enabled"`
	LastSeenAt       *time.Time `json:"lastSeenAt,omitempty"`
	CapabilitiesJSON string     `json:"-" gorm:"size:134217728"`
	WorkersJSON      string     `json:"-" gorm:"type:text"`
	CreatedAt        time.Time  `json:"createdAt"`
	UpdatedAt        time.Time  `json:"updatedAt"`
}

// ComfyBridgeRequest 保存待执行操作、租约和恢复检查点；清理时间仅在 Bridge 确认本地结果已处理后写入。
type ComfyBridgeRequest struct {
	ID             string     `json:"id" gorm:"primaryKey;size:64"`
	BridgeID       string     `json:"bridgeId" gorm:"index:idx_comfy_bridge_queue,priority:1;size:64"`
	OwnerScope     string     `json:"ownerScope" gorm:"size:16"`
	OwnerID        string     `json:"ownerId" gorm:"size:64"`
	TaskID         string     `json:"taskId" gorm:"index;size:64"`
	WorkflowID     string     `json:"workflowId,omitempty" gorm:"index:idx_comfy_bridge_workflow;size:255"`
	Kind           string     `json:"kind" gorm:"size:32"`
	Status         string     `json:"status" gorm:"index:idx_comfy_bridge_queue,priority:2;size:24"`
	PayloadJSON    string     `json:"-" gorm:"size:134217728"`
	ResultJSON     string     `json:"-" gorm:"size:134217728"`
	Error          string     `json:"error,omitempty" gorm:"type:text"`
	ClaimedAt      *time.Time `json:"claimedAt,omitempty"`
	LeaseToken     string     `json:"-" gorm:"size:64"`
	LeaseExpiresAt *time.Time `json:"leaseExpiresAt,omitempty" gorm:"index"`
	CheckpointJSON string     `json:"-" gorm:"type:text"`
	CompletedAt    *time.Time `json:"completedAt,omitempty"`
	CleanupReadyAt *time.Time `json:"cleanupReadyAt,omitempty" gorm:"index"`
	ExpiresAt      time.Time  `json:"expiresAt" gorm:"index"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}
