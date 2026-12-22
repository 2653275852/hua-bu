// 文件职责：定义系统/用户 Agent Skill 的元数据、正文和响应时附带的附件目录。
package model

const (
	AgentSkillSourceSystem = "system"
	AgentSkillSourceUser   = "user"
)

// AgentSkill 表示系统内置或用户自建的 Agent 工作流说明；HasFiles/Files 仅用于响应拼装，不入库。
type AgentSkill struct {
	ID              string           `json:"id" gorm:"primaryKey"`
	OwnerUserID     string           `json:"ownerUserId" gorm:"index"`
	Source          string           `json:"source" gorm:"index"`
	Name            string           `json:"name"`
	Description     string           `json:"description" gorm:"type:text"`
	CoverURL        string           `json:"coverUrl" gorm:"type:text"`
	CoverStorageKey string           `json:"coverStorageKey"`
	Content         string           `json:"content" gorm:"type:longtext"`
	Enabled         bool             `json:"enabled" gorm:"index"`
	Sort            int              `json:"sort"`
	CreatedAt       string           `json:"createdAt"`
	UpdatedAt       string           `json:"updatedAt"`
	HasFiles        bool             `json:"hasFiles" gorm:"-"`
	Files           []AgentSkillFile `json:"files,omitempty" gorm:"-"`
}
