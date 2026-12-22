// 文件职责：定义提示词库条目、分页筛选结果和管理员维护的提示词分类来源。
package model

// Prompt 保存可检索/置顶的提示词；GithubURL 仅作为响应来源信息，不写入数据库。
type Prompt struct {
	ID        string   `json:"id" gorm:"primaryKey"`
	Title     string   `json:"title" gorm:"type:text"`
	CoverURL  string   `json:"coverUrl"`
	Prompt    string   `json:"prompt" gorm:"type:text"`
	Tags      []string `json:"tags" gorm:"serializer:json"`
	Category  string   `json:"category" gorm:"index"`
	Pinned    bool     `json:"pinned" gorm:"index"`
	PinOrder  int      `json:"pinOrder"`
	GithubURL string   `json:"githubUrl" gorm:"-"`
	Preview   string   `json:"preview" gorm:"type:text"`
	CreatedAt string   `json:"createdAt"`
	UpdatedAt string   `json:"updatedAt"`
}

// PromptList 附带筛选器所需的标签和分类，避免客户端再发请求获取筛选项。
type PromptList struct {
	Items      []Prompt `json:"items"`
	Tags       []string `json:"tags"`
	Categories []string `json:"categories"`
	Total      int      `json:"total"`
}

// PromptCategory 记录分类展示信息及远程仓库来源，供管理员同步预存提示词。
type PromptCategory struct {
	Category    string `json:"category" gorm:"primaryKey"`
	Name        string `json:"name"`
	Description string `json:"description"`
	GithubURL   string `json:"githubUrl"`
	Remote      bool   `json:"remote"`
	UpdatedAt   string `json:"updatedAt"`
}
