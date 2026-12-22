// 文件职责：维护用户已归档媒体的来源地址映射，并在保存画布 JSON 时修复到对象存储的稳定引用。

package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"

	"github.com/tigerowo/infinite-canvas/repository"
)

type StoredMediaSource struct {
	SourceURL  string `json:"sourceUrl"`
	URL        string `json:"url"`
	StorageKey string `json:"storageKey"`
	MimeType   string `json:"mimeType"`
	Bytes      int64  `json:"bytes"`
}

func RegisterStorageObjectSource(ctx context.Context, id, source string) error {
	parsed, err := url.Parse(strings.TrimSpace(source))
	if err != nil || parsed.Host == "" || parsed.Scheme != "https" && parsed.Scheme != "http" {
		return errors.New("素材来源需要有效的 HTTP 图片或媒体地址")
	}
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return errors.New("请先登录")
	}
	return repository.SetStorageObjectSource(user.ID, id, parsed.String(), sha256Hex([]byte(parsed.String())))
}

func CurrentUserStoredMediaSources(ctx context.Context) ([]StoredMediaSource, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return nil, errors.New("请先登录")
	}
	return storedMediaSources(user.ID)
}

func storedMediaSources(userID string) ([]StoredMediaSource, error) {
	objects, err := repository.ListStorageSourceObjects(userID)
	if err != nil {
		return nil, err
	}
	result := make([]StoredMediaSource, 0, len(objects))
	for _, object := range objects {
		if object.PublicURL != "" {
			result = append(result, StoredMediaSource{SourceURL: "server:" + object.ID, URL: object.PublicURL, StorageKey: "server:" + object.ID, MimeType: object.MimeType, Bytes: object.Bytes})
			result = append(result, StoredMediaSource{SourceURL: object.PublicURL, URL: object.PublicURL, StorageKey: "server:" + object.ID, MimeType: object.MimeType, Bytes: object.Bytes})
			// Historic HTTP aliases only for this user's indexed object.
			if parsed, err := url.Parse(object.PublicURL); err == nil && parsed.Scheme == "https" {
				parsed.Scheme = "http"
				result = append(result, StoredMediaSource{SourceURL: parsed.String(), URL: object.PublicURL, StorageKey: "server:" + object.ID, MimeType: object.MimeType, Bytes: object.Bytes})
			}
		}
		if object.PublicURL != "" && object.SourceURL != "" {
			result = append(result, StoredMediaSource{SourceURL: object.SourceURL, URL: object.PublicURL, StorageKey: "server:" + object.ID, MimeType: object.MimeType, Bytes: object.Bytes})
		}
	}
	return result, nil
}

func rewriteStoredMediaValue(value any, sources map[string]StoredMediaSource) bool {
	changed := false
	switch item := value.(type) {
	case map[string]any:
		var primary *StoredMediaSource
		// 节点已有 storageKey 时以该用户索引为准；否则再从已登记的来源 URL 中寻找对象。
		if key, ok := item["storageKey"].(string); ok {
			if stored, found := sources[key]; found {
				copy := stored
				primary = &copy
				for _, field := range []string{"content", "dataUrl", "url"} {
					if old, ok := item[field].(string); ok && old != "" && old != stored.URL {
						item[field] = stored.URL
						changed = true
					}
				}
			}
		}
		for _, key := range []string{"content", "dataUrl", "url"} {
			if old, ok := item[key].(string); ok {
				if stored, found := sources[old]; found {
					copy := stored
					primary = &copy
					break
				}
			}
		}
		for key, child := range item {
			if key == "storageKey" {
				continue
			}
			if old, ok := child.(string); ok {
				if stored, found := sources[old]; found {
					item[key] = stored.URL
					changed = true
				}
			} else if rewriteStoredMediaValue(child, sources) {
				changed = true
			}
		}
		if primary != nil {
			item["storageKey"], item["bytes"], item["mimeType"] = primary.StorageKey, primary.Bytes, primary.MimeType
		}
	case []any:
		for i, child := range item {
			if old, ok := child.(string); ok {
				if stored, found := sources[old]; found {
					item[i] = stored.URL
					changed = true
				}
			} else if rewriteStoredMediaValue(child, sources) {
				changed = true
			}
		}
	}
	return changed
}

func RewriteStoredMediaJSON(userID string, raw []byte) ([]byte, error) {
	sources, err := storedMediaSources(userID)
	if err != nil || len(sources) == 0 {
		return raw, err
	}
	var payload any
	if json.Unmarshal(raw, &payload) != nil {
		return raw, nil
	}
	bySource := make(map[string]StoredMediaSource, len(sources))
	for _, source := range sources {
		bySource[source.SourceURL] = source
	}
	if !rewriteStoredMediaValue(payload, bySource) {
		return raw, nil
	}
	return json.Marshal(payload)
}
