package service

import (
	"errors"
	"path/filepath"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

func ListEnterpriseMaterials(q model.Query) (model.EnterpriseMaterialList, error) {
	return repository.ListEnterpriseMaterials(q)
}

func SaveEnterpriseMaterial(item model.EnterpriseMaterial) (model.EnterpriseMaterial, error) {
	if strings.TrimSpace(item.ID) == "" || strings.TrimSpace(item.Title) == "" || strings.TrimSpace(item.URL) == "" {
		return item, errors.New("企业素材信息不完整")
	}
	item.Title = strings.TrimSpace(item.Title)
	item.Source = "enterprise_upload"
	item.Category = strings.TrimSpace(item.Category)
	item.Description = strings.TrimSpace(item.Description)
	item.Tags = normalizeEnterpriseTags(item.Tags)
	item.UpdatedAt = time.Now().Format(time.RFC3339)
	if item.CreatedAt == "" {
		item.CreatedAt = item.UpdatedAt
	}
	if err := repository.SaveEnterpriseMaterial(item); err != nil {
		return item, err
	}
	return item, nil
}

func NewEnterpriseMaterial(upload UploadedStorageObject, title string) (model.EnterpriseMaterial, error) {
	kind := model.AssetTypeImage
	if strings.HasPrefix(strings.ToLower(upload.MimeType), "video/") {
		kind = model.AssetTypeVideo
	}
	if kind != model.AssetTypeImage && kind != model.AssetTypeVideo {
		return model.EnterpriseMaterial{}, errors.New("企业素材仅支持图片和视频")
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = filepath.Base(upload.StorageKey)
	}
	now := time.Now().Format(time.RFC3339)
	item := model.EnterpriseMaterial{
		ID: newID("enterprise-material"), Title: title, Type: kind, URL: upload.URL,
		StorageKey: upload.StorageKey, MimeType: upload.MimeType, Bytes: upload.Bytes, Source: "enterprise_upload",
		AnalysisStatus: "pending", CreatedAt: now, UpdatedAt: now,
	}
	if kind == model.AssetTypeImage {
		item.CoverURL = upload.URL
	}
	if err := repository.SaveEnterpriseMaterial(item); err != nil {
		return item, err
	}
	return item, nil
}

func GetEnterpriseMaterial(id string) (model.EnterpriseMaterial, error) {
	return repository.GetEnterpriseMaterial(id)
}

func ListRecoverableEnterpriseMaterialAnalyses() ([]model.EnterpriseMaterial, error) {
	return repository.ListRecoverableEnterpriseMaterialAnalyses()
}
func DeleteEnterpriseMaterial(id string) error { return repository.DeleteEnterpriseMaterial(id) }

func normalizeEnterpriseTags(values []string) []string {
	seen := map[string]bool{}
	result := make([]string, 0, len(values))
	for _, value := range values {
		tag := strings.TrimSpace(value)
		if tag != "" && !seen[tag] {
			seen[tag] = true
			result = append(result, tag)
		}
	}
	return result
}
