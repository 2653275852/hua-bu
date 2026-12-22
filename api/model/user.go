// 文件职责：定义账号、公开登录态、生成并发限制和算力点流水，并显式投影可返回客户端的账号字段。
package model

import "fmt"

type UserRole string

const (
	UserRoleGuest UserRole = "guest"
	UserRoleUser  UserRole = "user"
	UserRoleAdmin UserRole = "admin"
)

type UserStatus string

const (
	UserStatusActive UserStatus = "active"
	UserStatusBan    UserStatus = "ban"
)

// User 是持久化账号记录，含凭证和第三方登录标识；返回给客户端前必须转换为 AuthUser。
type User struct {
	ID                    string     `json:"id" gorm:"primaryKey"`
	Username              string     `json:"username" gorm:"uniqueIndex"`
	Password              string     `json:"password,omitempty"`
	Email                 string     `json:"email"`
	DisplayName           string     `json:"displayName"`
	AvatarURL             string     `json:"avatarUrl"`
	Role                  UserRole   `json:"role"`
	Credits               float64    `json:"credits" gorm:"type:decimal(20,2)"`
	ConcurrencyLimit      int        `json:"-" gorm:"default:20"`
	ImageConcurrencyLimit int        `json:"imageConcurrencyLimit" gorm:"default:0"`
	VideoConcurrencyLimit int        `json:"videoConcurrencyLimit" gorm:"default:0"`
	AudioConcurrencyLimit int        `json:"audioConcurrencyLimit" gorm:"default:0"`
	AffCode               string     `json:"affCode" gorm:"uniqueIndex"`
	AffCount              int        `json:"affCount"`
	InviterID             string     `json:"inviterId"`
	GithubID              string     `json:"githubId"`
	LinuxDoID             string     `json:"linuxDoId" gorm:"index"`
	WechatID              string     `json:"wechatId"`
	Status                UserStatus `json:"status"`
	LastLoginAt           string     `json:"lastLoginAt"`
	Extra                 string     `json:"extra" gorm:"type:text"`
	CreatedAt             string     `json:"createdAt"`
	UpdatedAt             string     `json:"updatedAt"`
}

// UserList 保存管理员用户列表及筛选后的总数。
type UserList struct {
	Items []User `json:"items"`
	Total int    `json:"total"`
}

// AuthUser 是登录态和 API 响应使用的公开用户投影，不包含密码、邮箱或第三方账号 ID。
type AuthUser struct {
	ID                    string   `json:"id"`
	Username              string   `json:"username"`
	DisplayName           string   `json:"displayName"`
	AvatarURL             string   `json:"avatarUrl"`
	Role                  UserRole `json:"role"`
	Credits               float64  `json:"credits"`
	ImageConcurrencyLimit int      `json:"imageConcurrencyLimit"`
	VideoConcurrencyLimit int      `json:"videoConcurrencyLimit"`
	AudioConcurrencyLimit int      `json:"audioConcurrencyLimit"`
	CreatedAt             string   `json:"createdAt"`
	UpdatedAt             string   `json:"updatedAt"`
}

// AuthSession 登录会话信息。
type AuthSession struct {
	Token string   `json:"token"`
	User  AuthUser `json:"user"`
}

// PublicUser 显式挑选允许暴露的账户字段，避免将数据库模型直接返回到接口。
func PublicUser(user User) AuthUser {
	return AuthUser{
		ID:                    user.ID,
		Username:              user.Username,
		DisplayName:           user.DisplayName,
		AvatarURL:             user.AvatarURL,
		Role:                  user.Role,
		Credits:               user.Credits,
		ImageConcurrencyLimit: user.ImageConcurrencyLimit,
		VideoConcurrencyLimit: user.VideoConcurrencyLimit,
		AudioConcurrencyLimit: user.AudioConcurrencyLimit,
		CreatedAt:             user.CreatedAt,
		UpdatedAt:             user.UpdatedAt,
	}
}

type GenerationConcurrencyLimitError struct {
	Kind  string
	Limit int
}

func (err GenerationConcurrencyLimitError) Error() string {
	return fmt.Sprintf("当前%s任务已达到并发上限（%d），请等待已有任务完成", err.Kind, err.Limit)
}

func (err GenerationConcurrencyLimitError) SafeMessage() string {
	return "当前用户提交任务已达上限"
}

type CreditLogType string

const (
	CreditLogTypeAdminAdjust CreditLogType = "admin_adjust"
	CreditLogTypeAIConsume   CreditLogType = "ai_consume"
	CreditLogTypeAIRefund    CreditLogType = "ai_refund"
)

// CreditLog 用户算力点变更流水。
type CreditLog struct {
	ID        string        `json:"id" gorm:"primaryKey"`
	UserID    string        `json:"userId" gorm:"index"`
	Type      CreditLogType `json:"type"`
	Amount    float64       `json:"amount" gorm:"type:decimal(20,2)"`
	Balance   float64       `json:"balance" gorm:"type:decimal(20,2)"`
	RelatedID string        `json:"relatedId"`
	Remark    string        `json:"remark"`
	Extra     string        `json:"extra" gorm:"type:text"`
	CreatedAt string        `json:"createdAt"`

	UserDisplayName string `json:"userDisplayName" gorm:"->;-:migration"`
}

type CreditLogList struct {
	Items []CreditLog `json:"items"`
	Total int         `json:"total"`
}
