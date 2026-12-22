// 文件职责：把用户上传或模型生成的媒体归档到对象存储，并在保存画布前校验媒体来源和可访问性。

package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

type ArchivedMedia struct {
	UploadedStorageObject
	Width  int `json:"width,omitempty"`
	Height int `json:"height,omitempty"`
}

var workflowArchiveLocks [64]sync.Mutex
var mediaArchiveSourceLocks [64]sync.Mutex
var verifiedArchiveURLs sync.Map

func probeArchivedMediaDuration(ctx context.Context, data []byte) (int64, error) {
	temp, err := os.CreateTemp("", "infinite-canvas-media-*")
	if err != nil {
		return 0, err
	}
	path := temp.Name()
	defer os.Remove(path)
	if _, err = temp.Write(data); err == nil {
		err = temp.Close()
	} else {
		_ = temp.Close()
	}
	if err != nil {
		return 0, err
	}
	duration, _, _, err := probeCompositionMedia(ctx, path)
	if err != nil {
		return 0, err
	}
	return int64(duration*1000 + 0.5), nil
}

func verifyArchivedMediaURL(ctx context.Context, source string) error {
	if !validStoragePublicURL(source) {
		return errors.New("对象存储需要公开 HTTP 或 HTTPS 地址")
	}
	if until, ok := verifiedArchiveURLs.Load(source); ok && time.Now().Before(until.(time.Time)) {
		return nil
	}
	checkCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(checkCtx, http.MethodGet, source, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Range", "bytes=0-15")
	response, err := SafeProxyHTTPClient().Do(req)
	if err != nil {
		return fmt.Errorf("对象存储公开读取失败：%w", err)
	}
	defer response.Body.Close()
	if response.Request != nil && (!validStoragePublicURL(response.Request.URL.String()) || strings.HasPrefix(source, "https://") && response.Request.URL.Scheme != "https") {
		return errors.New("对象存储重定向到无效地址或将 HTTPS 降级为 HTTP")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("对象存储文件不可读取 HTTP %d", response.StatusCode)
	}
	if strings.HasPrefix(response.Header.Get("Content-Type"), "text/") {
		return errors.New("对象地址返回文本而非媒体")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 16))
	if err != nil || len(data) == 0 {
		return errors.New("对象存储文件内容为空或不可读取")
	}
	verifiedArchiveURLs.Store(source, time.Now().Add(time.Minute))
	time.AfterFunc(time.Minute, func() { verifiedArchiveURLs.Delete(source) })
	return nil
}

var bridgeOutputPath = regexp.MustCompile("^/(?:outputs|api/comfy-outputs)/[a-fA-F0-9]{16,64}$")

// A completed, authenticated Bridge result may use only this deployment's
// explicitly configured loopback output origin. Never probe another Bridge.
func resolveBridgeOutputURL(target *url.URL, configured string) (*url.URL, bool, error) {
	if !bridgeOutputPath.MatchString(target.Path) || target.RawQuery != "" || target.ForceQuery || target.Fragment != "" || target.User != nil || target.Opaque != "" {
		return target, false, nil
	}
	configured = strings.TrimSpace(configured)
	if configured == "" {
		configured = "http://127.0.0.1:7203"
	}
	base, err := url.Parse(configured)
	if err != nil || base.Scheme != "http" || base.Hostname() != "127.0.0.1" || base.Port() == "" || base.User != nil || (base.Path != "" && base.Path != "/") || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" || base.Opaque != "" {
		return nil, false, errors.New("Bridge 结果读取地址配置无效，请检查 COMFY_BRIDGE_OUTPUT_BASE_URL")
	}
	if target.Host != "" || target.Scheme != "" {
		if target.Scheme != base.Scheme || target.Host != base.Host {
			return target, false, nil
		}
	}
	return &url.URL{Scheme: base.Scheme, Host: base.Host, Path: "/outputs/" + target.Path[strings.LastIndex(target.Path, "/")+1:]}, true, nil
}

func MediaArchiveUserContext(ctx context.Context, userID string) (context.Context, error) {
	user, found, err := repository.GetUserByID(userID)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, errors.New("素材所属用户不存在")
	}
	return WithUser(ctx, model.PublicUser(user)), nil
}

func archiveVideoTaskResult(task *model.VideoTask) error {
	if task.VideoURL == "" {
		return errors.New("视频完成但没有返回可归档内容")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	userCtx, err := MediaArchiveUserContext(ctx, task.UserID)
	if err != nil {
		return err
	}
	var channel model.ModelChannel
	if task.UserChannelID != "" {
		channel, err = SelectUserLocalModelChannelForModel(task.UserID, task.Model, task.UserChannelID)
	} else {
		channel, err = SelectModelChannelForModel(task.Model, task.ChannelID, false)
	}
	var auth *model.ModelChannel
	if err == nil && (IsGeminiChannel(channel) || IsTokenDanceChannel(channel)) {
		auth = &channel
	}
	media, err := archiveMediaSource(userCtx, task.VideoURL, "video", false, auth)
	if err != nil {
		return err
	}
	task.VideoURL, task.StorageKey, task.MimeType, task.Bytes, task.MediaDurationMs = media.URL, media.StorageKey, media.MimeType, media.Bytes, media.MediaDurationMs
	return nil
}

// ArchiveMediaSource returns only an indexed object-store result. Upstream URLs are ingestion sources.
func ArchiveMediaSource(ctx context.Context, source, kind string) (ArchivedMedia, error) {
	return archiveMediaSource(ctx, source, kind, false, nil)
}

func archiveMediaSource(ctx context.Context, source, kind string, bridge bool, channel *model.ModelChannel) (ArchivedMedia, error) {
	user, ok := UserFromContext(ctx)
	if !ok || user.ID == "" {
		return ArchivedMedia{}, errors.New("素材归档需要登录")
	}
	source = strings.TrimSpace(source)
	if source == "" {
		return ArchivedMedia{}, errors.New("素材地址为空")
	}
	key := sha256Hex([]byte(user.ID + ":" + source))
	mu := &mediaArchiveSourceLocks[int(key[0])%len(mediaArchiveSourceLocks)]
	// 同一用户并发提交相同来源时串行归档，避免重复下载并创建多个对象副本。
	mu.Lock()
	defer mu.Unlock()
	if object, found, err := repository.FindUserStoredMedia(user.ID, source); err != nil {
		return ArchivedMedia{}, err
	} else if found {
		if kind != "" && !strings.HasPrefix(object.MimeType, kind+"/") {
			return ArchivedMedia{}, errors.New("参考素材类型不匹配")
		}
		if !validStoragePublicURL(object.PublicURL) || object.Bytes <= 0 {
			return ArchivedMedia{}, errors.New("对象存储记录缺少公开 HTTP/HTTPS 地址或文件内容，不能标记为保存成功")
		}
		if err := verifyArchivedMediaURL(ctx, object.PublicURL); err != nil {
			return ArchivedMedia{}, err
		}
		return ArchivedMedia{UploadedStorageObject: UploadedStorageObject{ID: object.ID, URL: object.PublicURL, StorageKey: "server:" + object.ID, Bytes: object.Bytes, MimeType: object.MimeType, MediaDurationMs: object.MediaDurationMs}, Width: object.Width, Height: object.Height}, nil
	}
	active, err := HasActiveCloudStorage(ctx)
	if err != nil {
		return ArchivedMedia{}, err
	}
	if !active {
		return ArchivedMedia{}, errors.New("必须先配置可用的对象存储，素材保存后才能使用")
	}
	limit := int64(512 << 20)
	if kind == "image" {
		limit = 32 << 20
	} else if kind == "audio" {
		limit = 128 << 20
	}
	var data []byte
	var contentType string
	if strings.HasPrefix(source, "data:") {
		parts := strings.SplitN(source, ",", 2)
		if len(parts) != 2 || !strings.HasSuffix(parts[0], ";base64") {
			return ArchivedMedia{}, errors.New("无效的素材 Data URL")
		}
		if int64(len(parts[1])) > limit*4/3+4 {
			return ArchivedMedia{}, errors.New("素材超过归档大小限制")
		}
		data, err = base64.StdEncoding.DecodeString(parts[1])
		contentType = strings.TrimSuffix(strings.TrimPrefix(parts[0], "data:"), ";base64")
	} else {
		target, parseErr := url.Parse(source)
		if parseErr != nil {
			return ArchivedMedia{}, parseErr
		}
		client := SafeProxyHTTPClient()
		// Only a validated Comfy Bridge result may access this exact local output route.
		localBridge := false
		if bridge {
			target, localBridge, err = resolveBridgeOutputURL(target, config.Cfg.ComfyBridgeOutputBaseURL)
			if err != nil {
				return ArchivedMedia{}, err
			}
		}
		if localBridge {
			client = &http.Client{Timeout: 5 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("本地工作流产物禁止重定向") }}
		} else if target.Scheme != "http" && target.Scheme != "https" {
			return ArchivedMedia{}, errors.New("素材需要有效的 HTTP 地址或文件内容")
		}
		request, requestErr := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
		if requestErr != nil {
			return ArchivedMedia{}, requestErr
		}
		if channel != nil {
			base, _ := url.Parse(channel.BaseURL)
			if base != nil && strings.EqualFold(base.Host, target.Host) {
				SetModelChannelAuthHeader(request, *channel)
			}
		}
		response, requestErr := client.Do(request)
		if requestErr != nil {
			return ArchivedMedia{}, requestErr
		}
		defer response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			if response.StatusCode == 404 || response.StatusCode == 410 {
				return ArchivedMedia{}, errors.New("原素材链接已失效，且没有对象存储副本；请重新上传原文件或重新生成")
			}
			return ArchivedMedia{}, fmt.Errorf("下载素材失败 HTTP %d", response.StatusCode)
		}
		if response.ContentLength > limit {
			return ArchivedMedia{}, errors.New("素材超过归档大小限制")
		}
		data, err = io.ReadAll(io.LimitReader(response.Body, limit+1))
		contentType = strings.TrimSpace(strings.Split(response.Header.Get("Content-Type"), ";")[0])
	}
	if err != nil {
		return ArchivedMedia{}, err
	}
	if len(data) == 0 || int64(len(data)) > limit {
		return ArchivedMedia{}, errors.New("素材为空或超过归档大小限制")
	}
	hint := contentType
	detected := http.DetectContentType(data)
	if strings.HasPrefix(detected, "image/") || strings.HasPrefix(detected, "video/") || strings.HasPrefix(detected, "audio/") {
		contentType = detected
	}
	if kind == "audio" && detected == "video/mp4" && strings.HasPrefix(hint, "audio/") {
		contentType = "audio/mp4"
	}
	if strings.HasPrefix(detected, "text/") {
		return ArchivedMedia{}, errors.New("素材链接返回文本而非媒体文件")
	}
	if kind != "" && !strings.HasPrefix(contentType, kind+"/") {
		return ArchivedMedia{}, fmt.Errorf("返回内容不是有效的 %s 素材", kind)
	}
	if !strings.HasPrefix(contentType, "image/") && !strings.HasPrefix(contentType, "video/") && !strings.HasPrefix(contentType, "audio/") {
		return ArchivedMedia{}, errors.New("返回内容不是有效媒体")
	}
	object, err := UploadStorageObject(ctx, "", contentType, data)
	if err != nil {
		return ArchivedMedia{}, err
	}
	if !validStoragePublicURL(object.URL) {
		_ = DeleteStorageObject(ctx, object.ID, nil)
		return ArchivedMedia{}, errors.New("对象存储必须配置公开 HTTP 或 HTTPS 地址")
	}
	result := ArchivedMedia{UploadedStorageObject: object}
	if strings.HasPrefix(contentType, "image/") {
		if cfg, _, decodeErr := image.DecodeConfig(bytes.NewReader(data)); decodeErr == nil {
			result.Width, result.Height = cfg.Width, cfg.Height
		}
	}
	if result.Width > 0 || result.MediaDurationMs > 0 {
		if err := repository.SetStorageObjectMediaInfo(object.ID, result.Width, result.Height, result.MediaDurationMs); err != nil {
			_ = DeleteStorageObject(ctx, object.ID, nil)
			return ArchivedMedia{}, err
		}
	}
	if strings.HasPrefix(source, "http://") || strings.HasPrefix(source, "https://") {
		if err := RegisterStorageObjectSource(ctx, object.ID, source); err != nil {
			_ = DeleteStorageObject(ctx, object.ID, nil)
			return ArchivedMedia{}, err
		}
	}
	return result, nil
}

func ArchiveWorkflowReferences(ctx context.Context, input *WorkflowRunInput) error {
	for _, group := range []struct {
		kind  string
		items *[]string
	}{{"image", &input.ReferenceImages}, {"video", &input.ReferenceVideos}, {"audio", &input.ReferenceAudios}} {
		for index, source := range *group.items {
			stored, err := ArchiveMediaSource(ctx, source, group.kind)
			if err != nil {
				return fmt.Errorf("第 %d 个%s参考素材无法归档：%w", index+1, group.kind, err)
			}
			(*group.items)[index] = stored.URL
		}
	}
	for _, item := range []struct {
		kind  string
		value *string
	}{{"video", &input.SourceVideo}, {"image", &input.Mask}} {
		if *item.value != "" {
			stored, err := ArchiveMediaSource(ctx, *item.value, item.kind)
			if err != nil {
				return err
			}
			*item.value = stored.URL
		}
	}
	return nil
}

// ArchiveAIReferenceJSON archives media fields without interpreting prompts as media.
func ArchiveAIReferenceJSON(ctx context.Context, raw []byte) ([]byte, error) {
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return raw, err
	}
	keys := map[string]string{"images": "image", "image": "image", "image_url": "image", "image_urls": "image", "referenceImages": "image", "first_frame_image": "image", "last_frame_image": "image", "first_frame": "image", "last_frame": "image", "reference_audio": "audio", "referenceAudios": "audio", "audio_url": "audio", "audio_urls": "audio", "audio": "audio", "audios": "audio", "referenceVideos": "video", "video_url": "video", "video_urls": "video", "video": "video", "videos": "video", "sourceVideo": "video"}
	var walk func(any, string) (any, error)
	walk = func(v any, kind string) (any, error) {
		switch item := v.(type) {
		case string:
			if kind != "" && (strings.HasPrefix(item, "http://") || strings.HasPrefix(item, "https://") || strings.HasPrefix(item, "data:")) {
				stored, err := ArchiveMediaSource(ctx, item, kind)
				if err != nil {
					return nil, err
				}
				return stored.URL, nil
			}
		case []any:
			for i, child := range item {
				next, err := walk(child, kind)
				if err != nil {
					return nil, err
				}
				item[i] = next
			}
		case map[string]any:
			for key, child := range item {
				childKind := keys[key]
				if key == "url" && kind != "" {
					childKind = kind
				}
				next, err := walk(child, childKind)
				if err != nil {
					return nil, err
				}
				item[key] = next
			}
		}
		return v, nil
	}
	next, err := walk(value, "")
	if err != nil {
		return nil, err
	}
	return json.Marshal(next)
}

// A failed archive rejects the save; it must never erase a node's previous result.
func ArchiveCanvasProjectMedia(ctx context.Context, raw []byte) ([]byte, error) {
	var project map[string]any
	if err := json.Unmarshal(raw, &project); err != nil {
		return nil, err
	}
	nodes, _ := project["nodes"].([]any)
	for _, value := range nodes {
		node, ok := value.(map[string]any)
		if !ok {
			continue
		}
		kind, _ := node["type"].(string)
		if kind == "panorama" {
			kind = "image"
		}
		if kind != "image" && kind != "video" && kind != "audio" {
			continue
		}
		md, ok := node["metadata"].(map[string]any)
		if !ok {
			continue
		}
		source, _ := md["content"].(string)
		if key, _ := md["storageKey"].(string); source != "" && strings.HasPrefix(key, "server:") {
			user, _ := UserFromContext(ctx)
			if object, err := repository.GetStorageObject(strings.TrimPrefix(key, "server:")); err == nil && object.CreatedBy == user.ID && object.DeletedAt == "" && object.PublicURL != "" {
				source = object.PublicURL
			}
		}
		if source == "" {
			continue
		}
		if !strings.HasPrefix(source, "http://") && !strings.HasPrefix(source, "https://") && !strings.HasPrefix(source, "data:") {
			return nil, fmt.Errorf("节点 %v 只有本机缓存，尚未上传对象存储；画布未保存，原内容已保留", node["id"])
		}
		stored, err := ArchiveMediaSource(ctx, source, kind)
		if err != nil {
			return nil, fmt.Errorf("节点 %v 保存对象存储失败，画布未保存，原内容已保留：%w", node["id"], err)
		}
		md["content"], md["storageKey"], md["bytes"], md["mimeType"] = stored.URL, stored.StorageKey, stored.Bytes, stored.MimeType
		delete(md, "unavailableSourceUrl")
		if stored.Width > 0 {
			md["naturalWidth"], md["naturalHeight"] = stored.Width, stored.Height
		}
	}
	encoded, err := json.Marshal(project)
	if err != nil {
		return nil, err
	}
	user, _ := UserFromContext(ctx)
	return RewriteStoredMediaJSON(user.ID, encoded)
}
