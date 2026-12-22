// 文件职责：校验用户歌声音频、调用 SoulX 转换服务，并只返回已混入原伴奏的成品音轨。

package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	CanvasSingingVoiceConversionEndpoint = "/audio/singing-voice-conversion"
	SoulXSingerModel                     = "SoulX-Singer-SVC"
	SoulXSingerChannelID                 = "soulx-singer-svc-7406"
	maxSoulXSingerAudioBytes             = 128 << 20
)

type SoulXSingerConversionInput struct {
	SourceStorageKey               string `json:"sourceStorageKey"`
	VoiceReferenceStorageKey       string `json:"voiceReferenceStorageKey"`
	SourceHasAccompaniment         bool   `json:"sourceHasAccompaniment"`
	VoiceReferenceHasAccompaniment bool   `json:"voiceReferenceHasAccompaniment"`
}

func soulXSingerGradioOptions(input SoulXSingerConversionInput) []string {
	return []string{
		strconv.FormatBool(input.VoiceReferenceHasAccompaniment),
		"true", // the source is the accompanied song whose backing must be preserved
		"true", // SoulX must return the converted vocal mixed with the source backing
	}
}

func SoulXSingerRuntimeSettings() (model.SoulXSingerSetting, error) {
	settings, err := repository.GetSettings()
	if err != nil {
		return model.SoulXSingerSetting{}, err
	}
	return normalizePrivateSetting(settings.Private).SoulXSinger, nil
}

func ValidateSoulXSingerConversionInput(userID string, input SoulXSingerConversionInput) error {
	if strings.TrimSpace(userID) == "" {
		return errors.New("请先登录")
	}
	for _, storageKey := range []string{input.SourceStorageKey, input.VoiceReferenceStorageKey} {
		id, ok := soulXSingerStorageObjectID(storageKey)
		if !ok {
			return errors.New("原唱和音色参考必须先保存到服务器对象存储")
		}
		object, err := repository.GetStorageObject(id)
		if err != nil || object.DeletedAt != "" {
			return errors.New("歌声转换素材不存在或已失效")
		}
		if object.CreatedBy != userID {
			return errors.New("无权读取这份歌声转换素材")
		}
		if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(object.MimeType)), "audio/") {
			return errors.New("歌声转换只接受音频素材")
		}
		if object.Bytes <= 0 || object.Bytes > maxSoulXSingerAudioBytes {
			return errors.New("歌声转换音频不能为空且不能超过 128 MiB")
		}
	}
	return nil
}

func ConvertSoulXSinger(ctx context.Context, userID string, input SoulXSingerConversionInput) ([]byte, error) {
	if err := ValidateSoulXSingerConversionInput(userID, input); err != nil {
		return nil, err
	}
	config, err := SoulXSingerRuntimeSettings()
	if err != nil {
		return nil, fmt.Errorf("读取 SoulX 服务配置失败: %w", err)
	}
	if config.Enabled == nil || !*config.Enabled {
		return nil, errors.New("歌声音色转换服务当前未启用")
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(config.TimeoutSeconds)*time.Second)
	defer cancel()
	tempDir, err := os.MkdirTemp("", "canvas-soulx-svc-")
	if err != nil {
		return nil, fmt.Errorf("创建歌声转换临时目录失败: %w", err)
	}
	defer os.RemoveAll(tempDir)

	voicePath, err := downloadSoulXSingerInput(userID, input.VoiceReferenceStorageKey, tempDir, "voice")
	if err != nil {
		return nil, err
	}
	sourcePath, err := downloadSoulXSingerInput(userID, input.SourceStorageKey, tempDir, "source")
	if err != nil {
		return nil, err
	}
	outputPath := filepath.Join(tempDir, "converted.wav")
	gradioTempDir := filepath.Join(tempDir, "gradio-client")
	if err := os.Mkdir(gradioTempDir, 0o700); err != nil {
		return nil, fmt.Errorf("创建歌声转换下载目录失败: %w", err)
	}
	python := strings.TrimSpace(os.Getenv("SOULX_SINGER_PYTHON"))
	if python == "" {
		python = "/DATA/disk1/sun_server/soulx-singer-svc/.venv/bin/python"
	}
	baseURL := config.BaseURL
	// SoulX 会同时产出人声轨和混合轨；下方只接受 generated_mixed.wav，避免返回无伴奏结果。
	const clientScript = `import os,shutil,sys
from gradio_client import Client,handle_file
import numpy as np,soundfile as sf
base_url,voice_path,source_path,output_path,voice_has_accompaniment,source_has_accompaniment,mix_accompaniment=sys.argv[1:]
result=Client(base_url,verbose=False).predict(
    handle_file(voice_path), handle_file(source_path),
    voice_has_accompaniment=="true", source_has_accompaniment=="true",
    True, mix_accompaniment=="true", 0, 32, 1.0, 42, api_name="/_start_svc")
def audio_paths(value):
    if isinstance(value,str): return [value]
    if isinstance(value,dict): return [p for k in ("path","name","url") for p in audio_paths(value.get(k))]
    if isinstance(value,(tuple,list)): return [p for item in value for p in audio_paths(item)]
    return []
paths=[p for p in audio_paths(result) if p]
mixed=next((p for p in paths if os.path.basename(p).lower()=="generated_mixed.wav"),None)
if mixed is None:
    for path in paths:
        sibling=os.path.join(os.path.dirname(path),"generated_mixed.wav")
        if os.path.isfile(sibling): mixed=sibling; break
if mixed is None: raise RuntimeError("SoulX-Singer-SVC 未返回已混入原伴奏的音频")
if not os.path.isfile(mixed): raise RuntimeError("SoulX-Singer-SVC 返回的混合音频文件不存在")
audio,_=sf.read(mixed,dtype="float32",always_2d=True)
peak=float(np.max(np.abs(audio))) if audio.size else 0.0
if peak < 0.00001: raise RuntimeError("SoulX 返回的混合音频近乎静音；请检查原唱和音色参考")
shutil.copyfile(mixed,output_path)
`
	commandArgs := append([]string{"-c", clientScript, baseURL, voicePath, sourcePath, outputPath}, soulXSingerGradioOptions(input)...)
	cmd := exec.CommandContext(ctx, python, commandArgs...)
	cmd.Env = append(os.Environ(), "WANDB_MODE=disabled", "PYTHONUNBUFFERED=1", "GRADIO_TEMP_DIR="+gradioTempDir)
	commandOutput, err := cmd.CombinedOutput()
	if err != nil {
		detail := strings.TrimSpace(string(commandOutput))
		if len(detail) > 2400 {
			detail = detail[len(detail)-2400:]
		}
		return nil, fmt.Errorf("SoulX-Singer-SVC 转换失败: %s", firstNonEmpty(detail, err.Error()))
	}
	audio, err := os.ReadFile(outputPath)
	if err != nil {
		return nil, fmt.Errorf("读取 SoulX-Singer-SVC 输出失败: %w", err)
	}
	if len(audio) == 0 {
		return nil, errors.New("SoulX-Singer-SVC 返回了空音频")
	}
	if len(audio) > maxSoulXSingerAudioBytes {
		return nil, errors.New("歌声转换结果超过 128 MiB")
	}
	return audio, nil
}

func downloadSoulXSingerInput(userID, storageKey, tempDir, name string) (string, error) {
	id, ok := soulXSingerStorageObjectID(storageKey)
	if !ok {
		return "", errors.New("歌声转换素材必须先保存到服务器对象存储")
	}
	download, err := DownloadStorageObject(id, "")
	if err != nil {
		return "", fmt.Errorf("读取歌声转换素材失败: %w", err)
	}
	defer download.Stream.Close()
	if download.Object.CreatedBy != userID {
		return "", errors.New("无权读取这份歌声转换素材")
	}
	if download.Object.Bytes <= 0 || download.Object.Bytes > maxSoulXSingerAudioBytes {
		return "", errors.New("歌声转换音频为空或超过 128 MiB")
	}
	ext := soulXSingerAudioExtension(download.Object.ObjectKey, download.Object.MimeType)
	file, err := os.CreateTemp(tempDir, name+"-*"+ext)
	if err != nil {
		return "", err
	}
	filePath := file.Name()
	written, copyErr := io.Copy(file, io.LimitReader(download.Stream, maxSoulXSingerAudioBytes+1))
	closeErr := file.Close()
	if copyErr != nil {
		return "", copyErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	if written == 0 || written > maxSoulXSingerAudioBytes {
		return "", errors.New("歌声转换音频为空或超过 128 MiB")
	}
	return filePath, nil
}

func soulXSingerStorageObjectID(storageKey string) (string, bool) {
	storageKey = strings.TrimSpace(storageKey)
	if !strings.HasPrefix(storageKey, "server:") || strings.HasPrefix(storageKey, "server:webdav:") {
		return "", false
	}
	id := strings.TrimSpace(strings.TrimPrefix(storageKey, "server:"))
	if id == "" || strings.Contains(id, "/") {
		return "", false
	}
	return id, true
}

func soulXSingerAudioExtension(objectKey, mimeType string) string {
	ext := strings.ToLower(path.Ext(objectKey))
	switch ext {
	case ".wav", ".mp3", ".m4a", ".flac", ".ogg", ".opus", ".aac":
		return ext
	}
	switch strings.ToLower(strings.SplitN(mimeType, ";", 2)[0]) {
	case "audio/wav", "audio/x-wav", "audio/wave":
		return ".wav"
	case "audio/mpeg":
		return ".mp3"
	case "audio/mp4", "audio/x-m4a", "audio/aac", "audio/x-aac":
		return ".m4a"
	case "audio/flac", "audio/x-flac":
		return ".flac"
	case "audio/ogg":
		return ".ogg"
	default:
		return ".wav"
	}
}
