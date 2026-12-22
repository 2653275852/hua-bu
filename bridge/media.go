package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"net/url"
	"path/filepath"
	"strings"
	"time"
)

const maxReferenceBytes int64 = 64 << 20

var referenceHTTP = publicMediaClient()

type outputItem struct {
	Filename  string
	Subfolder string
	Type      string
	Kind      string
}

func uploadReferences(ctx context.Context, cache *referenceCache, comfy string, payload jsonMap) (map[string]string, error) {
	files := map[string]string{}
	for _, group := range []any{payload["referenceImages"], payload["referenceVideos"], payload["referenceAudios"], payload["sourceVideo"], payload["mask"]} {
		values := sliceValue(group)
		if len(values) == 0 && group != nil {
			values = []any{group}
		}
		for _, raw := range values {
			media, ok := mapValue(raw)
			if !ok {
				continue
			}
			uploadedName, err := cache.ensure(ctx, comfy, media)
			if err != nil {
				return nil, err
			}
			if uploadedName == "" {
				continue
			}
			if id := stringValue(media["id"]); id != "" {
				files[id] = uploadedName
			}
		}
	}
	return files, nil
}

type referenceData struct {
	Bytes        []byte
	MimeType     string
	ETag         string
	LastModified string
	NotModified  bool
}

func fetchReferenceMedia(ctx context.Context, media jsonMap, previous *referenceSource) (referenceData, error) {
	dataURL := stringValue(media["dataUrl"])
	mimeType := firstNonEmpty(stringValue(media["mimeType"]), stringValue(media["type"]))
	if strings.HasPrefix(dataURL, "data:") {
		comma := strings.IndexByte(dataURL, ',')
		if comma < 0 {
			return referenceData{}, errors.New("参考素材 data URL 格式无效")
		}
		header := dataURL[5:comma]
		if mimeType == "" {
			mimeType = strings.Split(header, ";")[0]
		}
		data, err := base64.StdEncoding.DecodeString(dataURL[comma+1:])
		if err != nil {
			return referenceData{}, errors.New("参考素材 data URL 编码无效")
		}
		if int64(len(data)) > maxReferenceBytes {
			return referenceData{}, errors.New("参考素材超过 64MB")
		}
		return referenceData{Bytes: data, MimeType: firstNonEmpty(mimeType, "application/octet-stream")}, nil
	}
	remoteURL := stringValue(media["url"])
	if remoteURL == "" {
		return referenceData{}, nil
	}
	if err := assertPublicRemoteURL(remoteURL); err != nil {
		return referenceData{}, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, remoteURL, nil)
	if err != nil {
		return referenceData{}, err
	}
	request.Header.Set("Accept-Encoding", "identity")
	request.Header.Set("Cache-Control", "no-cache")
	if previous != nil {
		if previous.ETag != "" {
			request.Header.Set("If-None-Match", previous.ETag)
		} else if previous.LastModified != "" {
			request.Header.Set("If-Modified-Since", previous.LastModified)
		}
	}
	response, err := referenceHTTP.Do(request)
	if err != nil {
		return referenceData{}, fmt.Errorf("下载远程参考素材失败：%w", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotModified && previous != nil {
		return referenceData{NotModified: true}, nil
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return referenceData{}, fmt.Errorf("下载远程参考素材失败 HTTP %d", response.StatusCode)
	}
	if response.ContentLength > maxReferenceBytes {
		return referenceData{}, errors.New("远程参考素材超过 64MB")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxReferenceBytes+1))
	if err != nil {
		return referenceData{}, err
	}
	if int64(len(data)) > maxReferenceBytes {
		return referenceData{}, errors.New("远程参考素材超过 64MB")
	}
	if mimeType == "" {
		mimeType = strings.TrimSpace(strings.Split(response.Header.Get("Content-Type"), ";")[0])
	}
	return referenceData{Bytes: data, MimeType: firstNonEmpty(mimeType, "application/octet-stream"),
		ETag: response.Header.Get("ETag"), LastModified: response.Header.Get("Last-Modified")}, nil
}

func uploadComfyMedia(ctx context.Context, comfy, name, mimeType string, data []byte) (referenceFile, error) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": "image", "filename": name}))
	header.Set("Content-Type", mimeType)
	part, err := writer.CreatePart(header)
	if err != nil {
		return referenceFile{}, err
	}
	if _, err := part.Write(data); err != nil {
		return referenceFile{}, err
	}
	for key, value := range map[string]string{"type": "input", "subfolder": referenceSubfolder, "overwrite": "false"} {
		if err := writer.WriteField(key, value); err != nil {
			return referenceFile{}, err
		}
	}
	if err := writer.Close(); err != nil {
		return referenceFile{}, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(comfy, "/")+"/upload/image", body)
	if err != nil {
		return referenceFile{}, err
	}
	request.Header.Set("Content-Type", writer.FormDataContentType())
	response, err := comfyHTTP.Do(request)
	if err != nil {
		return referenceFile{}, err
	}
	defer response.Body.Close()
	dataResponse, _ := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return referenceFile{}, fmt.Errorf("ComfyUI 上传参考素材失败 HTTP %d: %.500s", response.StatusCode, dataResponse)
	}
	var payload jsonMap
	if json.Unmarshal(dataResponse, &payload) != nil {
		return referenceFile{}, errors.New("ComfyUI 上传响应不是有效 JSON")
	}
	uploadedName := stringValue(payload["name"])
	if uploadedName == "" {
		return referenceFile{}, errors.New("ComfyUI 上传响应缺少文件名")
	}
	file := referenceFile{Name: uploadedName, Subfolder: stringValue(payload["subfolder"]), Size: int64(len(data))}
	if err := file.validate(); err != nil {
		return referenceFile{}, err
	}
	return file, nil
}

func assertPublicRemoteURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil {
		return errors.New("远程参考素材只允许无凭证的 HTTP/HTTPS 公网地址")
	}
	hostname := strings.ToLower(strings.Trim(parsed.Hostname(), "[]"))
	if hostname == "localhost" || strings.HasSuffix(hostname, ".localhost") || strings.HasSuffix(hostname, ".local") {
		return errors.New("拒绝访问本机或私网远程参考素材地址")
	}
	addresses, err := net.DefaultResolver.LookupIPAddr(context.Background(), hostname)
	if err != nil || len(addresses) == 0 {
		return errors.New("远程参考素材域名无法解析")
	}
	for _, address := range addresses {
		if isPrivateIP(address.IP) {
			return errors.New("拒绝访问解析到本机或私网的远程参考素材地址")
		}
	}
	return nil
}

func publicMediaClient() *http.Client {
	transport := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		addresses, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil || len(addresses) == 0 {
			return nil, errors.New("远程参考素材域名无法解析")
		}
		for _, candidate := range addresses {
			if isPrivateIP(candidate.IP) {
				return nil, errors.New("拒绝访问解析到本机或私网的远程参考素材地址")
			}
		}
		dialer := &net.Dialer{Timeout: 15 * time.Second}
		return dialer.DialContext(ctx, network, net.JoinHostPort(addresses[0].IP.String(), port))
	}}
	return &http.Client{
		Timeout:   2 * time.Minute,
		Transport: transport,
		CheckRedirect: func(request *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("远程参考素材重定向次数过多")
			}
			return assertPublicRemoteURL(request.URL.String())
		},
	}
}

func isPrivateIP(ip net.IP) bool {
	if ip == nil || ip.IsUnspecified() || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() {
		return true
	}
	if ipv4 := ip.To4(); ipv4 != nil {
		return ipv4[0] == 0 || (ipv4[0] == 100 && ipv4[1] >= 64 && ipv4[1] <= 127) || (ipv4[0] == 192 && ipv4[1] == 0) || (ipv4[0] == 198 && (ipv4[1] == 18 || ipv4[1] == 19)) || ipv4[0] >= 224
	}
	return false
}

func collectResultFromBackend(store *recoveryStore, mode string, history jsonMap, backend string) (jsonMap, error) {
	outputs := make([]outputItem, 0)
	root, _ := mapValue(history["outputs"])
	for _, nodeID := range sortedNodeIDs(root) {
		collectOutputItems(root[nodeID], "", &outputs)
	}
	if len(outputs) == 0 {
		return nil, errors.New("ComfyUI 没有返回可下载产物")
	}
	images := make([]any, 0)
	var video, audio jsonMap
	videoIsOutput := false
	for _, item := range outputs {
		resultID, err := newLocalOutputID()
		if err != nil {
			return nil, fmt.Errorf("生成 ComfyUI 本地结果 ID 失败：%w", err)
		}
		mimeType := mimeForName(item.Filename)
		if err := store.saveLocalOutput(localOutput{
			Comfy:     backend,
			ResultID:  resultID,
			Filename:  item.Filename,
			Subfolder: item.Subfolder,
			Type:      firstNonEmpty(item.Type, "output"),
		}); err != nil {
			return nil, fmt.Errorf("保存 ComfyUI 本地结果索引失败：%w", err)
		}
		value := jsonMap{
			"url":      store.outputURL(resultID),
			"resultId": resultID,
			"mimeType": mimeType,
			"name":     item.Filename,
			"local":    true,
		}
		switch item.Kind {
		case "video":
			if video == nil || item.Type != "temp" || !videoIsOutput {
				video = value
				videoIsOutput = item.Type != "temp"
			}
		case "audio":
			audio = value
		case "image":
			images = append(images, value)
		}
	}
	if mode == "video" && video != nil {
		return jsonMap{"mode": "video", "video": video}, nil
	}
	if mode == "audio" && audio != nil {
		return jsonMap{"mode": "audio", "audio": audio}, nil
	}
	if len(images) > 0 {
		return jsonMap{"mode": "image", "images": images}, nil
	}
	if video != nil {
		return jsonMap{"mode": "video", "video": video}, nil
	}
	if audio != nil {
		return jsonMap{"mode": "audio", "audio": audio}, nil
	}
	return nil, errors.New("ComfyUI 没有返回可用产物")
}

func collectOutputItems(value any, forcedKind string, output *[]outputItem) {
	if items := sliceValue(value); len(items) > 0 {
		for _, child := range items {
			collectOutputItems(child, forcedKind, output)
		}
		return
	}
	item, ok := mapValue(value)
	if !ok {
		return
	}
	if filename := stringValue(item["filename"]); filename != "" {
		kind := forcedKind
		if kind == "" {
			kind = outputKind(filename)
		}
		if kind != "other" {
			*output = append(*output, outputItem{Filename: filename, Subfolder: stringValue(item["subfolder"]), Type: firstNonEmpty(stringValue(item["type"]), "output"), Kind: kind})
		}
		return
	}
	for key, child := range item {
		kind := ""
		switch key {
		case "videos":
			kind = "video"
		case "audio", "audios":
			kind = "audio"
		case "images", "gifs", "files":
			kind = forcedKind
		}
		collectOutputItems(child, kind, output)
	}
}

func safeName(value string) string {
	var result strings.Builder
	for _, character := range value {
		if (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') || (character >= '0' && character <= '9') || character == '_' || character == '-' {
			result.WriteRune(character)
		}
		if result.Len() >= 64 {
			break
		}
	}
	if result.Len() == 0 {
		return "reference"
	}
	return result.String()
}

func extensionForMime(value string) string {
	mediaType, _, _ := mime.ParseMediaType(value)
	switch strings.ToLower(mediaType) {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/bmp":
		return ".bmp"
	case "image/avif":
		return ".avif"
	case "video/mp4":
		return ".mp4"
	case "video/webm":
		return ".webm"
	case "video/quicktime":
		return ".mov"
	case "video/x-matroska":
		return ".mkv"
	case "audio/mpeg":
		return ".mp3"
	case "audio/wav", "audio/x-wav":
		return ".wav"
	case "audio/ogg":
		return ".ogg"
	case "audio/mp4", "audio/x-m4a":
		return ".m4a"
	case "audio/flac":
		return ".flac"
	case "audio/aac":
		return ".aac"
	default:
		return ".bin"
	}
}

func mimeForName(value string) string {
	extension := strings.ToLower(filepath.Ext(value))
	switch extension {
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".mp4", ".m4v":
		return "video/mp4"
	case ".mkv":
		return "video/x-matroska"
	case ".wav":
		return "audio/wav"
	case ".ogg":
		return "audio/ogg"
	case ".flac":
		return "audio/flac"
	case ".m4a":
		return "audio/mp4"
	case ".aac":
		return "audio/aac"
	case ".mp3":
		return "audio/mpeg"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	case ".png":
		return "image/png"
	case ".bmp":
		return "image/bmp"
	case ".avif":
		return "image/avif"
	default:
		return "application/octet-stream"
	}
}

func outputKind(value string) string {
	extension := strings.ToLower(filepath.Ext(value))
	if stringIn(extension, ".mp4", ".webm", ".mov", ".m4v", ".mkv") {
		return "video"
	}
	if stringIn(extension, ".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac") {
		return "audio"
	}
	if stringIn(extension, ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif") {
		return "image"
	}
	return "other"
}
