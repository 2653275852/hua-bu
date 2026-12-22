// 文件职责：定义用户保存的创作工作流模板，区分所有权、公开范围和模板变量配置 JSON。
package model

// CreativeWorkflow 是用户保存的工作流模板；Scope 控制是否公开发现，但所有权始终属于创建者。
type CreativeWorkflow struct {
	ID          string `json:"id" gorm:"primaryKey"`
	OwnerUserID string `json:"ownerUserId" gorm:"index"`
	Scope       string `json:"scope" gorm:"index"` // private 仅本人可见，public 可被其他用户发现。
	Name        string `json:"name" gorm:"index"`
	Category    string `json:"category" gorm:"index"`
	Description string `json:"description"`
	Data        string `json:"data" gorm:"type:text"` // JSON：工作流变量与配置。
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
	LastRunAt   string `json:"lastRunAt"`
}
