package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/tigerowo/infinite-canvas/model"
)

const ModelChannelProtocolIndexTTS2 = "indextts2"

const indexTTS2Model = "IndexTTS2"

var (
	indexTTS2PollInterval = 2 * time.Second
	indexTTS2RetryDelay   = 3 * time.Second
	indexTTS2MaxWait      = 2 * time.Hour
)

type IndexTTS2Job struct {
	TaskID        string `json:"task_id"`
	Kind          string `json:"kind"`
	Status        string `json:"status"`
	Progress      int    `json:"progress"`
	QueuePosition int    `json:"queue_position"`
	ResultURL     string `json:"result_url"`
	Error         string `json:"error"`
}

func IsIndexTTS2Channel(channel model.ModelChannel) bool {
	return strings.EqualFold(strings.TrimSpace(channel.Protocol), ModelChannelProtocolIndexTTS2)
}

func IndexTTS2Models() []string {
	return []string{indexTTS2Model}
}

func BuildIndexTTS2URL(baseURL string, path string) string {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if strings.HasSuffix(strings.ToLower(baseURL), "/v1") {
		return baseURL + path
	}
	return baseURL + "/v1" + path
}

// 将统一语音接口的 JSON 请求转成 IndexTTS2 multipart；参考音频由服务端下载后直接上传。
func TranslateIndexTTS2Audio(channel model.ModelChannel, modelName string, body []byte) ([]byte, string, error) {
	var payload struct {
		Input          string   `json:"input"`
		Text           string   `json:"text"`
		ReferenceAudio string   `json:"reference_audio"`
		EmotionText    string   `json:"emotion_text"`
		EmotionWeight  *float64 `json:"emotion_weight"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, "", errors.New("IndexTTS2 请求参数格式错误")
	}
	text := strings.TrimSpace(payload.Input)
	if text == "" {
		text = strings.TrimSpace(payload.Text)
	}
	if text == "" {
		return nil, "", errors.New("IndexTTS2 缺少生成文本")
	}
	if utf8.RuneCountInString(text) > 1000 {
		return nil, "", errors.New("IndexTTS2 文本不能超过 1000 个字符")
	}
	if utf8.RuneCountInString(strings.TrimSpace(payload.EmotionText)) > 200 {
		return nil, "", errors.New("IndexTTS2 情绪描述不能超过 200 个字符")
	}
	voiceURL := strings.TrimSpace(payload.ReferenceAudio)
	if voiceURL == "" {
		return nil, "", errors.New("IndexTTS2 需要连接并选择音色参考音频节点")
	}
	voice, contentType, err := downloadIndexTTS2Reference(voiceURL)
	if err != nil {
		return nil, "", err
	}

	var buffer bytes.Buffer
	writer := multipart.NewWriter(&buffer)
	if err := writer.WriteField("text", text); err != nil {
		return nil, "", err
	}
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="voice"; filename="voice%s"`, indexTTS2Extension(contentType)))
	header.Set("Content-Type", contentType)
	file, err := writer.CreatePart(header)
	if err != nil {
		return nil, "", err
	}
	if _, err := file.Write(voice); err != nil {
		return nil, "", err
	}
	if emotion := strings.TrimSpace(payload.EmotionText); emotion != "" {
		if err := writer.WriteField("emotion_text", emotion); err != nil {
			return nil, "", err
		}
	}
	if payload.EmotionWeight != nil {
		weight := *payload.EmotionWeight
		if weight < 0 {
			weight = 0
		}
		if weight > 1 {
			weight = 1
		}
		if err := writer.WriteField("emotion_weight", fmt.Sprintf("%g", weight)); err != nil {
			return nil, "", err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return buffer.Bytes(), writer.FormDataContentType(), nil
}

// 提交异步任务并等待上游队列；结果 URL 为一次性资源，因此只下载一次并直接返回音频字节。
func GenerateIndexTTS2Queued(ctx context.Context, channel model.ModelChannel, modelName string, body []byte, onUpdate func(IndexTTS2Job)) ([]byte, string, error) {
	multipartBody, contentType, err := TranslateIndexTTS2Audio(channel, modelName, body)
	if err != nil {
		return nil, "", err
	}
	waitCtx := ctx
	cancel := func() {}
	if indexTTS2MaxWait > 0 {
		waitCtx, cancel = context.WithTimeout(ctx, indexTTS2MaxWait)
	}
	defer cancel()

	jobsURL := BuildIndexTTS2URL(channel.BaseURL, "/tts/jobs")
	var job IndexTTS2Job
	for {
		response, requestErr := indexTTS2Request(waitCtx, channel, http.MethodPost, jobsURL, multipartBody, contentType)
		if requestErr != nil {
			return nil, "", requestErr
		}
		payload, readErr := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		response.Body.Close()
		if readErr != nil {
			return nil, "", readErr
		}
		if response.StatusCode == http.StatusTooManyRequests {
			// 429 表示提交未进入任务队列，按 Retry-After 重试提交；收到 task_id 后只轮询，不再重提。
			job = IndexTTS2Job{Status: "queued", Progress: 0}
			if onUpdate != nil {
				onUpdate(job)
			}
			if err := waitIndexTTS2(waitCtx, indexTTS2RetryAfter(response.Header.Get("Retry-After"))); err != nil {
				return nil, "", err
			}
			continue
		}
		if response.StatusCode >= http.StatusBadRequest {
			return nil, "", indexTTS2ResponseError(payload, response.StatusCode)
		}
		if err := json.Unmarshal(payload, &job); err != nil || strings.TrimSpace(job.TaskID) == "" {
			return nil, "", errors.New("IndexTTS2 异步任务返回格式错误")
		}
		if onUpdate != nil {
			onUpdate(job)
		}
		break
	}

	statusURL := jobsURL + "/" + url.PathEscape(job.TaskID)
	for {
		status := strings.ToLower(strings.TrimSpace(job.Status))
		switch status {
		case "completed":
			resultURL, err := indexTTS2ResultURL(statusURL, job.ResultURL)
			if err != nil {
				return nil, "", err
			}
			response, err := indexTTS2Request(waitCtx, channel, http.MethodGet, resultURL, nil, "")
			if err != nil {
				return nil, "", err
			}
			payload, readErr := io.ReadAll(io.LimitReader(response.Body, 64<<20))
			response.Body.Close()
			if readErr != nil {
				return nil, "", readErr
			}
			if response.StatusCode >= http.StatusBadRequest {
				return nil, "", indexTTS2ResponseError(payload, response.StatusCode)
			}
			if len(payload) == 0 {
				return nil, "", errors.New("IndexTTS2 返回了空音频")
			}
			mimeType := strings.TrimSpace(strings.Split(response.Header.Get("Content-Type"), ";")[0])
			if mimeType == "" || !strings.HasPrefix(strings.ToLower(mimeType), "audio/") {
				mimeType = "audio/wav"
			}
			return payload, mimeType, nil
		case "failed":
			message := strings.TrimSpace(job.Error)
			if message == "" {
				message = "IndexTTS2 生成失败"
			}
			return nil, "", errors.New(message)
		case "queued", "waiting_for_result_slot", "running", "downloading", "":
		default:
			return nil, "", fmt.Errorf("IndexTTS2 返回未知任务状态：%s", job.Status)
		}
		if err := waitIndexTTS2(waitCtx, indexTTS2PollInterval); err != nil {
			return nil, "", err
		}
		response, err := indexTTS2Request(waitCtx, channel, http.MethodGet, statusURL, nil, "")
		if err != nil {
			return nil, "", err
		}
		payload, readErr := io.ReadAll(io.LimitReader(response.Body, 1<<20))
		response.Body.Close()
		if readErr != nil {
			return nil, "", readErr
		}
		if response.StatusCode >= http.StatusBadRequest {
			return nil, "", indexTTS2ResponseError(payload, response.StatusCode)
		}
		if err := json.Unmarshal(payload, &job); err != nil {
			return nil, "", errors.New("IndexTTS2 任务状态返回格式错误")
		}
		if onUpdate != nil {
			onUpdate(job)
		}
	}
}

func indexTTS2Request(ctx context.Context, channel model.ModelChannel, method string, target string, body []byte, contentType string) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	SetModelChannelAuthHeader(request, channel)
	response, err := HTTPClientForChannel(channel).Do(request)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("IndexTTS2 请求失败：%w", err)
	}
	return response, nil
}

func indexTTS2RetryAfter(value string) time.Duration {
	value = strings.TrimSpace(value)
	if seconds, err := strconv.Atoi(value); err == nil && seconds >= 0 {
		return time.Duration(seconds) * time.Second
	}
	if at, err := time.Parse(http.TimeFormat, value); err == nil {
		if delay := time.Until(at); delay > 0 {
			return delay
		}
	}
	return indexTTS2RetryDelay
}

func waitIndexTTS2(ctx context.Context, delay time.Duration) error {
	if delay <= 0 {
		delay = time.Millisecond
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// 上游可返回相对结果路径或绝对 URL；相对路径按任务状态 URL 解析，避免重复拼错 API 前缀。
func indexTTS2ResultURL(statusURL string, resultURL string) (string, error) {
	resultURL = strings.TrimSpace(resultURL)
	if resultURL == "" {
		return statusURL + "/result", nil
	}
	if !strings.HasPrefix(resultURL, "/") && !strings.Contains(resultURL, "://") {
		return strings.TrimRight(statusURL, "/") + "/" + strings.TrimLeft(resultURL, "/"), nil
	}
	base, err := url.Parse(statusURL)
	if err != nil {
		return "", err
	}
	reference, err := url.Parse(resultURL)
	if err != nil {
		return "", err
	}
	return base.ResolveReference(reference).String(), nil
}

func indexTTS2ResponseError(payload []byte, statusCode int) error {
	var response struct {
		Error   string `json:"error"`
		Message string `json:"message"`
		Detail  string `json:"detail"`
	}
	_ = json.Unmarshal(payload, &response)
	message := strings.TrimSpace(response.Error)
	if message == "" {
		message = strings.TrimSpace(response.Message)
	}
	if message == "" {
		message = strings.TrimSpace(response.Detail)
	}
	if message == "" {
		message = strings.TrimSpace(string(payload))
	}
	if message == "" {
		message = http.StatusText(statusCode)
	}
	return fmt.Errorf("IndexTTS2 请求失败（%d）：%s", statusCode, message)
}

func indexTTS2Extension(contentType string) string {
	switch strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0])) {
	case "audio/mpeg", "audio/mp3":
		return ".mp3"
	case "audio/mp4", "audio/m4a", "audio/x-m4a":
		return ".m4a"
	case "audio/flac", "audio/x-flac":
		return ".flac"
	case "audio/ogg":
		return ".ogg"
	default:
		return ".wav"
	}
}

func downloadIndexTTS2Reference(voiceURL string) ([]byte, string, error) {
	response, err := adminModelHTTPClient.Get(voiceURL)
	if err != nil {
		return nil, "", errors.New("音色参考音频下载失败")
	}
	defer response.Body.Close()
	if response.StatusCode >= http.StatusBadRequest {
		return nil, "", errors.New("音色参考音频下载失败")
	}
	contentType := response.Header.Get("Content-Type")
	if mediaType, _, err := mime.ParseMediaType(contentType); err == nil {
		contentType = mediaType
	}
	if !strings.HasPrefix(strings.ToLower(contentType), "audio/") {
		contentType = "audio/wav"
	}
	voice, err := io.ReadAll(io.LimitReader(response.Body, 21<<20))
	if err != nil || len(voice) == 0 {
		return nil, "", errors.New("音色参考音频下载失败")
	}
	return voice, contentType, nil
}
