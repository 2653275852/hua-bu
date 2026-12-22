// 文件职责：定义 Agent Skill 附属目录和文本文件记录，区分路径、类型、排序及正文。
package model

const (
	AgentSkillFileKindFolder = "folder"
	AgentSkillFileKindFile   = "file"
)

// AgentSkillFile 保存系统或用户 Skill 的附属目录和文本文件；根 SKILL.md 继续使用 AgentSkill.Content。
type AgentSkillFile struct {
	SkillID   string `json:"-" gorm:"primaryKey"`
	Path      string `json:"path" gorm:"primaryKey"`
	Kind      string `json:"kind"`
	Content   string `json:"content" gorm:"type:text"`
	Sort      int    `json:"sort"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}
