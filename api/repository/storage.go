package repository

import (
	"github.com/tigerowo/infinite-canvas/model"
	"time"
)

// 只匹配当前用户未删除且有公开地址的归档对象；data URL 是临时内容，不作为可复用对象记录。
func FindUserStoredMedia(userID, source string) (model.StorageObject, bool, error) {
	if len(source) > 5 && source[:5] == "data:" {
		return model.StorageObject{}, false, nil
	}
	db, err := DB()
	if err != nil {
		return model.StorageObject{}, false, err
	}
	var object model.StorageObject
	result := db.Where("created_by = ? AND deleted_at = '' AND public_url <> '' AND (public_url = ? OR source_url = ?)", userID, source, source).Order("created_at DESC").Limit(1).Find(&object)
	return object, result.RowsAffected > 0, result.Error
}

func SetStorageObjectMediaInfo(id string, width, height int, mediaDurationMs int64) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Model(&model.StorageObject{}).Where("id = ?", id).Updates(map[string]any{"width": width, "height": height, "media_duration_ms": mediaDurationMs}).Error
}

func ListStorageSourceObjects(userID string) ([]model.StorageObject, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var objects []model.StorageObject
	err = db.Where("created_by = ? AND public_url <> '' AND deleted_at = ''", userID).Order("created_at ASC").Find(&objects).Error
	return objects, err
}

func SetStorageObjectSource(userID, id, source, hash string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Model(&model.StorageObject{}).Where("id = ? AND created_by = ?", id, userID).
		Updates(map[string]any{"source_url": source, "source_hash": hash}).Error
}

func SaveStorageObject(object model.StorageObject) (model.StorageObject, error) {
	db, err := DB()
	if err != nil {
		return model.StorageObject{}, err
	}
	return object, db.Save(&object).Error
}

func GetStorageObject(id string) (model.StorageObject, error) {
	db, err := DB()
	if err != nil {
		return model.StorageObject{}, err
	}
	var object model.StorageObject
	err = db.First(&object, "id = ?", id).Error
	return object, err
}

// 保留对象行并写入删除时间，列表和来源复用查询据此排除该对象。
func DeleteStorageObjectRecord(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Model(&model.StorageObject{}).Where("id = ?", id).Update("deleted_at", time.Now().UTC().Format(time.RFC3339Nano)).Error
}
