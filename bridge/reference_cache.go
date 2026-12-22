package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const referenceSubfolder = "canvas-references"

var referenceLocks [64]sync.Mutex

type referenceCache struct{ root string }

type referenceFile struct {
	Name      string
	Subfolder string
	Size      int64
}

type referenceSource struct {
	Digest       string
	MimeType     string
	ETag         string
	LastModified string
	File         referenceFile
}

func (file referenceFile) validate() error {
	if file.Name == "" || file.Name == "." || file.Name == ".." || strings.ContainsAny(file.Name, "/\\\x00\r\n") || strings.ContainsAny(file.Subfolder, "\\\x00\r\n") || strings.HasPrefix(file.Subfolder, "/") {
		return errors.New("ComfyUI 返回了无效的参考素材路径")
	}
	for _, part := range strings.Split(file.Subfolder, "/") {
		if part == ".." || part == "." {
			return errors.New("ComfyUI 返回了无效的参考素材目录")
		}
	}
	return nil
}

func (file referenceFile) workflowPath() string { return path.Join(file.Subfolder, file.Name) }

func referenceKey(value string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(value))) }

func (cache *referenceCache) entryPath(comfy, kind, key string) string {
	if cache == nil || cache.root == "" {
		return ""
	}
	// Include port and proxy prefix: workers may have separate input folders.
	return filepath.Join(cache.root, referenceKey(strings.TrimRight(comfy, "/")), kind, key+".json")
}

func readReferenceEntry(filename string, value any) bool {
	return filename != "" && readJSONFile(filename, value) == nil
}

func saveReferenceEntry(filename string, value any) error {
	if filename == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(filename), 0700); err != nil {
		return err
	}
	return writeJSONAtomic(filename, value)
}

func referenceExists(ctx context.Context, comfy string, file referenceFile) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := file.validate(); err != nil {
		return false, err
	}
	query := url.Values{"filename": {file.Name}, "subfolder": {file.Subfolder}, "type": {"input"}}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(comfy, "/")+"/view?"+query.Encode(), nil)
	if err != nil {
		return false, err
	}
	request.Header.Set("Range", "bytes=0-0")
	request.Header.Set("Cache-Control", "no-cache")
	request.Header.Set("Accept-Encoding", "identity")
	response, err := comfyHTTP.Do(request)
	if err != nil {
		return false, fmt.Errorf("检查 ComfyUI 参考素材失败：%w", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusPartialContent {
		return false, fmt.Errorf("检查 ComfyUI 参考素材失败 HTTP %d", response.StatusCode)
	}
	size := response.ContentLength
	if response.StatusCode == http.StatusPartialContent {
		_, total, found := strings.Cut(response.Header.Get("Content-Range"), "/")
		if !found {
			return false, errors.New("ComfyUI 参考素材响应缺少文件长度")
		}
		size, err = strconv.ParseInt(total, 10, 64)
		if err != nil {
			return false, errors.New("ComfyUI 参考素材文件长度无效")
		}
	}
	return size == file.Size, nil
}

func (cache *referenceCache) ensure(ctx context.Context, comfy string, media jsonMap) (string, error) {
	remoteURL := stringValue(media["url"])
	sourcePath := cache.entryPath(comfy, "sources", referenceKey(remoteURL))
	var previous referenceSource
	var conditional *referenceSource
	if remoteURL != "" && !strings.HasPrefix(stringValue(media["dataUrl"]), "data:") && readReferenceEntry(sourcePath, &previous) && (previous.ETag != "" || previous.LastModified != "") {
		conditional = &previous
	}
	data, err := fetchReferenceMedia(ctx, media, conditional)
	if err != nil {
		return "", err
	}
	if data.NotModified {
		exists, err := referenceExists(ctx, comfy, previous.File)
		if err != nil {
			return "", err
		}
		if exists {
			fmt.Printf("ComfyUI reference cache hit (source unchanged): target=%s file=%s\n", referenceKey(comfy)[:12], previous.File.workflowPath())
			return previous.File.workflowPath(), nil
		}
		// A valid source does not prove the target still has its uploaded file.
		data, err = fetchReferenceMedia(ctx, media, nil)
		if err != nil {
			return "", err
		}
	}
	if len(data.Bytes) == 0 {
		return "", nil
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(data.Bytes))
	name := "sha256_" + digest + extensionForMime(data.MimeType)
	lockKey := sha256.Sum256([]byte(strings.TrimRight(comfy, "/") + "\n" + name))
	lock := &referenceLocks[int(lockKey[0])%len(referenceLocks)]
	lock.Lock()
	defer lock.Unlock()
	file := referenceFile{Name: name, Subfolder: referenceSubfolder, Size: int64(len(data.Bytes))}
	contentPath := cache.entryPath(comfy, "content", referenceKey(name))
	var saved referenceFile
	if readReferenceEntry(contentPath, &saved) && saved.Size == file.Size && saved.validate() == nil {
		file = saved
	}
	exists, err := referenceExists(ctx, comfy, file)
	if err != nil {
		return "", err
	}
	if !exists {
		file, err = uploadComfyMedia(ctx, comfy, name, data.MimeType, data.Bytes)
		if err != nil {
			return "", err
		}
		fmt.Printf("ComfyUI reference cache uploaded: target=%s file=%s bytes=%d\n", referenceKey(comfy)[:12], file.workflowPath(), len(data.Bytes))
	} else {
		fmt.Printf("ComfyUI reference cache hit: target=%s file=%s\n", referenceKey(comfy)[:12], file.workflowPath())
	}
	if err := saveReferenceEntry(contentPath, file); err != nil {
		return "", fmt.Errorf("保存参考素材缓存索引失败：%w", err)
	}
	if remoteURL != "" && !strings.HasPrefix(stringValue(media["dataUrl"]), "data:") {
		source := referenceSource{Digest: digest, MimeType: data.MimeType, ETag: data.ETag, LastModified: data.LastModified, File: file}
		if err := saveReferenceEntry(sourcePath, source); err != nil {
			return "", fmt.Errorf("保存参考素材来源索引失败：%w", err)
		}
	}
	return file.workflowPath(), nil
}
