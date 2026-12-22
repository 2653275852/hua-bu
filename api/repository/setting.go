package repository

import (
	"encoding/json"
	"errors"

	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 分别读取 public 与 private 两条配置记录，并组合为服务层使用的设置快照。
func GetSettings() (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return model.Settings{}, err
	}
	var items []model.Setting
	if err := db.Find(&items).Error; err != nil {
		return model.Settings{}, err
	}
	result := model.Settings{}
	for _, item := range items {
		if item.Key == model.SettingKeyPrivate {
			_ = json.Unmarshal(item.Value, &result.Private)
		} else if item.Key == model.SettingKeyPublic {
			_ = json.Unmarshal(item.Value, &result.Public)
		}
	}
	return result, nil
}

// 只覆盖 public/private 两条设置记录，不影响 Agent 初始化等独立系统标记。
func SaveSettings(settings model.Settings, now string) (model.Settings, error) {
	db, err := DB()
	if err != nil {
		return settings, err
	}
	publicValue, _ := json.Marshal(settings.Public)
	privateValue, _ := json.Marshal(settings.Private)
	items := []model.Setting{
		{Key: model.SettingKeyPublic, Value: publicValue, CreatedAt: now, UpdatedAt: now},
		{Key: model.SettingKeyPrivate, Value: privateValue, CreatedAt: now, UpdatedAt: now},
	}
	err = db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&items).Error
	return settings, err
}

// 读取单独的系统设置键，供初始化版本等内部标记使用，不加载 public/private 文档。
func GetSetting(key model.SettingKey) (model.Setting, bool, error) {
	db, err := DB()
	if err != nil {
		return model.Setting{}, false, err
	}
	var item model.Setting
	err = db.First(&item, "`key` = ?", key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return model.Setting{}, false, nil
	}
	return item, err == nil, err
}

// 更新单独的系统设置键，避免写内部标记时覆盖整份公开或私有设置。
func SaveSetting(key model.SettingKey, value json.RawMessage, now string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	item := model.Setting{Key: key, Value: value, CreatedAt: now, UpdatedAt: now}
	return db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "key"}},
		DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"}),
	}).Create(&item).Error
}
