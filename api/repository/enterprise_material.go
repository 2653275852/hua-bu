package repository

import (
	"gorm.io/gorm"

	"github.com/tigerowo/infinite-canvas/model"
)

func ListEnterpriseMaterials(q model.Query) (model.EnterpriseMaterialList, error) {
	db, err := DB()
	if err != nil {
		return model.EnterpriseMaterialList{}, err
	}
	q.Normalize()
	tx := db.Model(&model.EnterpriseMaterial{})
	if q.Keyword != "" {
		like := "%" + q.Keyword + "%"
		tx = tx.Where("title LIKE ? OR description LIKE ? OR suggested_description LIKE ? OR category LIKE ?", like, like, like, like)
	}
	if q.Type != "" && q.Type != "all" && q.Type != "全部" {
		tx = tx.Where("type = ?", q.Type)
	}
	if len(q.Tags) > 0 {
		condition := db.Model(&model.EnterpriseMaterial{}).Where("1 = 0")
		for _, tag := range q.Tags {
			if db.Dialector.Name() == "mysql" {
				condition = condition.Or("JSON_CONTAINS(tags, JSON_QUOTE(?))", tag)
			} else {
				condition = condition.Or("EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)", tag)
			}
		}
		tx = tx.Where(condition)
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return model.EnterpriseMaterialList{}, err
	}
	var items []model.EnterpriseMaterial
	if err := tx.Order("created_at DESC").Offset(q.Offset()).Limit(q.PageSize).Find(&items).Error; err != nil {
		return model.EnterpriseMaterialList{}, err
	}
	var all []model.EnterpriseMaterial
	if err := db.Select("tags", "category").Find(&all).Error; err != nil {
		return model.EnterpriseMaterialList{}, err
	}
	tags, categories, seenTags, seenCategories := []string{}, []string{}, map[string]bool{}, map[string]bool{}
	for _, item := range all {
		if item.Category != "" && !seenCategories[item.Category] {
			seenCategories[item.Category] = true
			categories = append(categories, item.Category)
		}
		for _, tag := range item.Tags {
			if tag != "" && !seenTags[tag] {
				seenTags[tag] = true
				tags = append(tags, tag)
			}
		}
	}
	return model.EnterpriseMaterialList{Items: items, Tags: tags, Categories: categories, Total: int(total)}, nil
}

func SaveEnterpriseMaterial(item model.EnterpriseMaterial) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Save(&item).Error
}

func GetEnterpriseMaterial(id string) (model.EnterpriseMaterial, error) {
	db, err := DB()
	if err != nil {
		return model.EnterpriseMaterial{}, err
	}
	var item model.EnterpriseMaterial
	err = db.First(&item, "id = ?", id).Error
	return item, err
}

func ListRecoverableEnterpriseMaterialAnalyses() ([]model.EnterpriseMaterial, error) {
	db, err := DB()
	if err != nil {
		return nil, err
	}
	var items []model.EnterpriseMaterial
	err = db.Where("analysis_status = ?", "processing").Find(&items).Error
	if err == gorm.ErrRecordNotFound {
		return []model.EnterpriseMaterial{}, nil
	}
	return items, err
}

func DeleteEnterpriseMaterial(id string) error {
	db, err := DB()
	if err != nil {
		return err
	}
	return db.Delete(&model.EnterpriseMaterial{}, "id = ?", id).Error
}
