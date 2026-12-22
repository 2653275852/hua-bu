// 文件职责：定义按用户分别同步的模型渠道、存储设置、历史兼容数据和资产 JSON 字段。
package model

// UserConfig 将每个用户的渠道/存储配置、图片历史和资产数据保存在同一行，字段分别更新以支持独立同步。
type UserConfig struct {
	UserID          string `json:"userId" gorm:"primaryKey"`
	ModelConfig     string `json:"modelConfig" gorm:"size:134217728"`
	StorageProvider string `json:"storageProvider" gorm:"type:text"`
	ImageHistory    string `json:"imageHistory" gorm:"type:text"`
	AssetData       string `json:"assetData" gorm:"type:text"`
	CreatedAt       string `json:"createdAt"`
	UpdatedAt       string `json:"updatedAt"`
}
