package service

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var compositionSubmitMu sync.Mutex
var compositionWorkerOnce sync.Once
var compositionCancels sync.Map
var compositionSpeakerLine = regexp.MustCompile(`^\s*(?:[-*•]\s*)?(?:[【\[]\s*)?([^：:\r\n]{1,24}?)(?:\s*[】\]])?\s*[：:]\s*(.*?)\s*$`)
var compositionGenericSpeaker = regexp.MustCompile(`(?i)^(?:旁白|画外音|内心|独白|解说|主持人|角色\s*\d*|speaker\s*\d*|s\d+)$`)
var compositionRoleSpeaker = regexp.MustCompile(`(?:经理|老板|总监|主管|同事|客户|老师|医生|护士|警察|师傅|父亲|母亲|爸爸|妈妈|爷爷|奶奶|哥哥|姐姐|弟弟|妹妹|男孩|女孩|男人|女人)$`)
var compositionSpeakerTag = regexp.MustCompile(`(?i)\s*[（(]\s*S\d+\s*[)）]\s*$`)
var compositionHanSpeaker = regexp.MustCompile(`^[\p{Han}·・]+$`)
var compositionNonSpeakerLabel = regexp.MustCompile(`^(?:时间|地点|场景|画面|动作|镜头|运镜|声音|音效|音乐|光线|色彩|风格|负面|说明|备注|提示|字幕|台词|对白|旁白内容|要求|参数|时长|比例|分辨率)$`)

const compositionMaxFile = int64(512 << 20)

type CompositionCreateInput struct {
	SourceID string                `json:"sourceId"`
	NodeID   string                `json:"nodeId"`
	Plan     model.CompositionPlan `json:"plan"`
}

func compositionBinary(name string) string {
	if path := strings.TrimSpace(os.Getenv(strings.ToUpper(name) + "_PATH")); path != "" {
		if !filepath.IsAbs(path) {
			if executable, err := os.Executable(); err == nil {
				return filepath.Join(filepath.Dir(executable), path)
			}
		}
		return path
	}
	if executable, err := os.Executable(); err == nil {
		filename := name
		if runtime.GOOS == "windows" {
			filename += ".exe"
		}
		packaged := filepath.Join(filepath.Dir(executable), "runtime", "ffmpeg", "bin", filename)
		if info, statErr := os.Stat(packaged); statErr == nil && !info.IsDir() {
			return packaged
		}
	}
	return name
}

func compositionDimensions(plan model.CompositionPlan) (int, int) {
	long := 1280
	if plan.Resolution == "1080P" {
		long = 1920
	}
	short := long * 9 / 16
	switch plan.AspectRatio {
	case "9:16":
		return short, long
	case "1:1":
		return short, short
	case "4:3":
		return short * 4 / 3, short
	case "3:4":
		return short, short * 4 / 3
	default:
		return long, short
	}
}

func ValidateCompositionPlan(plan *model.CompositionPlan) error {
	if len(plan.Clips) < 1 {
		return errors.New("合成时间线为空，请至少添加一个镜头后重试")
	}
	if len(plan.Clips) > 60 || len(plan.Audio) > 12 {
		return errors.New("合成镜头或音轨超过限制：最多 60 个镜头、12 条音轨")
	}
	if plan.AspectRatio == "" {
		plan.AspectRatio = "16:9"
	}
	if plan.Resolution == "" {
		plan.Resolution = "720P"
	}
	if plan.SubtitleSize == "" {
		plan.SubtitleSize = "standard"
	}
	if !strings.Contains("|16:9|9:16|1:1|4:3|3:4|", "|"+plan.AspectRatio+"|") || (plan.Resolution != "720P" && plan.Resolution != "1080P") {
		return errors.New("合成画幅或分辨率无效")
	}
	if !strings.Contains("|small|standard|large|", "|"+plan.SubtitleSize+"|") {
		return errors.New("字幕大小无效")
	}
	valid := func(nodeID, source string, start, end, offset, volume float64) bool {
		u, err := url.Parse(source)
		if nodeID == "" || err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
			return false
		}
		for _, n := range []float64{start, end, offset, volume} {
			if math.IsNaN(n) || math.IsInf(n, 0) || n < 0 {
				return false
			}
		}
		return start < 1800 && end <= 1800 && (end == 0 || end > start) && offset <= 1800 && volume <= 2
	}
	for _, clip := range plan.Clips {
		if !valid(clip.NodeID, clip.URL, clip.Start, clip.End, 0, clip.Volume) {
			return errors.New("镜头参数无效：需要节点、对象存储 HTTPS 地址、有效裁剪时间和 0～2 倍音量")
		}
		if len([]rune(clip.Text)) > 5000 {
			return errors.New("单个镜头的字幕原文不能超过 5000 字")
		}
	}
	for _, audio := range plan.Audio {
		if !valid(audio.NodeID, audio.URL, audio.Start, audio.End, audio.Offset, audio.Volume) {
			return errors.New("音轨参数无效：检查素材、裁剪、起始位置及音量")
		}
		if len([]rune(audio.Text)) > 5000 {
			return errors.New("单条字幕原文不能超过 5000 字")
		}
	}
	return nil
}

func CreateCompositionTask(ctx context.Context, input CompositionCreateInput) (model.CompositionTask, error) {
	user, ok := UserFromContext(ctx)
	if !ok {
		return model.CompositionTask{}, errors.New("请先登录")
	}
	if strings.TrimSpace(input.SourceID) == "" || strings.TrimSpace(input.NodeID) == "" || len(input.NodeID) > 191 || len(input.SourceID) > 191 {
		return model.CompositionTask{}, errors.New("缺少画布或合成节点 ID")
	}
	if err := ValidateCompositionPlan(&input.Plan); err != nil {
		return model.CompositionTask{}, err
	}
	for _, binary := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(compositionBinary(binary)); err != nil {
			return model.CompositionTask{}, fmt.Errorf("服务器未安装 %s，请配置可执行文件或 %s_PATH", binary, strings.ToUpper(binary))
		}
	}
	enabled, err := HasActiveCloudStorage(ctx)
	if err != nil {
		return model.CompositionTask{}, err
	}
	if !enabled {
		return model.CompositionTask{}, errors.New("请先配置对象存储，合成结果必须归档后才能成功")
	}
	// 只允许当前用户已登记的对象存储素材；FFmpeg 仅处理后续下载到临时目录的本地文件。
	for _, clip := range input.Plan.Clips {
		if err := compositionOwnedMedia(user.ID, clip.URL, "video/"); err != nil {
			return model.CompositionTask{}, err
		}
	}
	for _, audio := range input.Plan.Audio {
		if err := compositionOwnedMedia(user.ID, audio.URL, "audio/"); err != nil {
			return model.CompositionTask{}, err
		}
		object, found, err := repository.FindUserStoredMedia(user.ID, audio.URL)
		if err != nil {
			return model.CompositionTask{}, err
		}
		if found {
			reference, err := repository.IsSingingReferenceObject(user.ID, object.ID)
			if err != nil {
				return model.CompositionTask{}, err
			}
			if err := validateSingingCompositionAudio(input.Plan, audio, reference); err != nil {
				return model.CompositionTask{}, err
			}
		}
	}
	compositionSubmitMu.Lock()
	defer compositionSubmitMu.Unlock()
	active, err := repository.ActiveCompositionTask(user.ID, input.SourceID, input.NodeID)
	if err != nil {
		return active, err
	}
	if active.ID != "" {
		return active, nil
	}
	data, err := json.Marshal(input.Plan)
	if err != nil {
		return model.CompositionTask{}, err
	}
	task := model.CompositionTask{ID: "compose-" + uuid.NewString(), UserID: user.ID, SourceID: input.SourceID, NodeID: input.NodeID, Status: "queued", Stage: "等待合成", PlanJSON: string(data), CreatedAt: now(), UpdatedAt: now()}
	err = repository.CreateCompositionTask(task)
	return task, err
}

// 已作为演唱参考的混合音频若作为成片音轨播放，必须静音原视频片段，避免参考歌声重复混入。
func validateSingingCompositionAudio(plan model.CompositionPlan, audio model.CompositionAudio, reference bool) error {
	if !reference || audio.Volume == 0 {
		return nil
	}
	for _, clip := range plan.Clips {
		if clip.Volume > 0 {
			return errors.New("演唱参考音频已作为成片音轨，请将视频片段原声音量设为0，避免重复歌声")
		}
	}
	return nil
}

func compositionOwnedMedia(userID, source, prefix string) error {
	object, found, err := repository.FindUserStoredMedia(userID, source)
	if err != nil {
		return err
	}
	if !found || object.PublicURL != source || object.Bytes <= 0 || object.Bytes > compositionMaxFile || !strings.HasPrefix(object.MimeType, prefix) {
		return errors.New("素材尚未归档到当前账号对象存储、类型不匹配或超过 512 MB；请先上传/重新生成素材")
	}
	return nil
}

func GetCompositionTask(userID, id string) (model.CompositionTask, error) {
	return repository.GetCompositionTask(userID, id)
}

func CancelCompositionTask(userID, id string) (model.CompositionTask, error) {
	task, err := repository.GetCompositionTask(userID, id)
	if err != nil {
		return task, err
	}
	_, err = repository.UpdateCompositionTask(userID, id, map[string]any{"status": "cancelled", "stage": "已取消", "completed_at": now()})
	if err != nil {
		return task, err
	}
	if cancel, ok := compositionCancels.Load(id); ok {
		cancel.(context.CancelFunc)()
	}
	return repository.GetCompositionTask(userID, id)
}

func StartCompositionWorker() {
	compositionWorkerOnce.Do(func() {
		if err := repository.InterruptCompositionTasks(); err != nil {
			log.Printf("composition recovery failed: %v", err)
		}
		go func() {
			for {
				task, err := repository.NextCompositionTask()
				if err != nil {
					time.Sleep(2 * time.Second)
					continue
				}
				func() {
					defer func() {
						if r := recover(); r != nil {
							_, _ = repository.UpdateCompositionTask(task.UserID, task.ID, map[string]any{"status": "failed", "error": "合成任务异常终止，请重试", "completed_at": now()})
							log.Printf("composition panic: %v", r)
						}
					}()
					runCompositionTask(task)
				}()
			}
		}()
	})
}

func runCompositionTask(task model.CompositionTask) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	compositionCancels.Store(task.ID, context.CancelFunc(cancel))
	defer compositionCancels.Delete(task.ID)
	defer cancel()
	changed, err := repository.UpdateCompositionTask(task.UserID, task.ID, map[string]any{"status": "processing", "stage": "读取素材", "progress": 1})
	if err != nil || !changed {
		return
	}
	var plan model.CompositionPlan
	err = json.Unmarshal([]byte(task.PlanJSON), &plan)
	progress := func(p int, stage string) {
		changed, updateErr := repository.UpdateCompositionTask(task.UserID, task.ID, map[string]any{"progress": p, "stage": stage})
		if updateErr != nil || !changed {
			cancel()
		}
	}
	var output string
	var duration float64
	var dir string
	if err == nil {
		dir, err = os.MkdirTemp("", "canvas-composition-")
	}
	if dir != "" {
		defer os.RemoveAll(dir)
	}
	if err == nil {
		output, duration, err = renderComposition(ctx, plan, dir, progress)
	}
	var archived UploadedStorageObject
	if err == nil {
		progress(96, "保存对象存储")
		var userCtx context.Context
		userCtx, err = MediaArchiveUserContext(ctx, task.UserID)
		if err == nil {
			var data []byte
			data, err = os.ReadFile(output)
			if err == nil {
				archived, err = UploadStorageObject(userCtx, "composition.mp4", "video/mp4", data)
			}
		}
	}
	if err != nil {
		message := err.Error()
		if ctx.Err() != nil {
			message = "合成已取消或超时，请重试"
		}
		_, _ = repository.UpdateCompositionTask(task.UserID, task.ID, map[string]any{"status": "failed", "stage": "合成失败", "error": message, "completed_at": now()})
		return
	}
	_, _ = repository.UpdateCompositionTask(task.UserID, task.ID, map[string]any{"status": "completed", "stage": "合成完成", "progress": 100, "url": archived.URL, "storage_key": archived.StorageKey, "mime_type": archived.MimeType, "bytes": archived.Bytes, "duration_seconds": duration, "completed_at": now()})
}

type compositionProbe struct {
	Streams []struct {
		CodecType string `json:"codec_type"`
		Width     int    `json:"width"`
		Height    int    `json:"height"`
		Duration  string `json:"duration"`
	} `json:"streams"`
	Format struct {
		Duration string `json:"duration"`
	} `json:"format"`
}

func probeCompositionMedia(ctx context.Context, path string) (float64, bool, bool, error) {
	if err := ctx.Err(); err != nil {
		return 0, false, false, err
	}
	binary, err := exec.LookPath(compositionBinary("ffprobe"))
	if err != nil {
		return 0, false, false, errors.New("后端音视频处理组件 ffprobe 不可用，请检查 FFPROBE_PATH 配置")
	}
	data, err := exec.CommandContext(ctx, binary, "-v", "error", "-show_entries", "stream=codec_type,width,height,duration:format=duration", "-of", "json", path).Output()
	if err != nil {
		if ctx.Err() != nil {
			return 0, false, false, ctx.Err()
		}
		return 0, false, false, errors.New("无法读取素材，请确认文件完整且为有效音视频")
	}
	var probe compositionProbe
	if err = json.Unmarshal(data, &probe); err != nil {
		return 0, false, false, err
	}
	duration, _ := strconv.ParseFloat(probe.Format.Duration, 64)
	video, audio := false, false
	for _, stream := range probe.Streams {
		if stream.CodecType == "audio" {
			audio = true
		}
		if stream.CodecType == "video" {
			video = true
			if stream.Width > 8192 || stream.Height > 8192 {
				return 0, false, false, errors.New("素材分辨率超过 8192 像素")
			}
		}
	}
	if math.IsNaN(duration) || math.IsInf(duration, 0) || duration <= 0 || duration > 1800 {
		return 0, false, false, errors.New("素材时长无效或超过 30 分钟")
	}
	return duration, video, audio, nil
}

func downloadCompositionMedia(ctx context.Context, source, path string) (int64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, source, nil)
	if err != nil {
		return 0, err
	}
	response, err := SafeProxyHTTPClient().Do(req)
	if err != nil {
		return 0, errors.New("下载对象存储素材失败")
	}
	defer response.Body.Close()
	if response.StatusCode != 200 || response.Request.URL.Scheme != "https" {
		return 0, fmt.Errorf("对象存储素材无法公开读取 HTTP %d", response.StatusCode)
	}
	file, err := os.Create(path)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	n, err := io.Copy(file, io.LimitReader(response.Body, compositionMaxFile+1))
	if err != nil {
		return n, err
	}
	if n == 0 || n > compositionMaxFile {
		return n, errors.New("素材为空或超过 512 MB")
	}
	return n, nil
}

func compositionTrimDuration(duration, start, end float64) (float64, error) {
	if start >= duration {
		return 0, errors.New("裁剪起点超出素材时长")
	}
	if end == 0 {
		end = duration
	}
	if end > duration+0.1 || end <= start {
		return 0, errors.New("裁剪终点超出素材时长或早于起点")
	}
	return math.Min(end, duration) - start, nil
}

type compositionCaption struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type compositionAlignment struct {
	Captions []compositionCaption `json:"captions"`
}

func normalizeCompositionSpokenText(text string) string {
	lines := strings.Split(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n"), "\n")
	type spokenLine struct{ raw, label, dialogue string }
	parsed := make([]spokenLine, len(lines))
	for i, line := range lines {
		parsed[i].raw = strings.TrimSpace(line)
		if match := compositionSpeakerLine.FindStringSubmatch(line); len(match) == 3 && strings.TrimSpace(match[2]) != "" {
			parsed[i].label, parsed[i].dialogue = strings.TrimSpace(match[1]), strings.TrimSpace(match[2])
		}
	}
	result := make([]string, 0, len(parsed))
	for _, line := range parsed {
		value := line.raw
		label := compositionSpeakerTag.ReplaceAllString(line.label, "")
		runes := utf8.RuneCountInString(label)
		likelyName := !compositionNonSpeakerLabel.MatchString(label) && (compositionGenericSpeaker.MatchString(label) || compositionRoleSpeaker.MatchString(label) || runes >= 2 && runes <= 6 && compositionHanSpeaker.MatchString(label))
		if line.dialogue != "" && likelyName {
			value = line.dialogue
		}
		if value != "" {
			result = append(result, value)
		}
	}
	return strings.TrimSpace(strings.Join(result, "\n"))
}

func alignCompositionAudio(ctx context.Context, path, text, dir string, index int, start, duration, offset float64) ([]compositionCaption, error) {
	return compositionAudioCaptions(ctx, path, text, dir, "audio", index, start, duration, offset)
}

func transcribeCompositionVideo(ctx context.Context, path, dir string, index int, start, duration, offset float64) ([]compositionCaption, error) {
	return compositionAudioCaptions(ctx, path, "", dir, "video", index, start, duration, offset)
}

func compositionAudioCaptions(ctx context.Context, path, text, dir, kind string, index int, start, duration, offset float64) ([]compositionCaption, error) {
	return requestTimedAudioCaptions(ctx, path, normalizeCompositionSpokenText(text), dir, kind, index, start, duration, offset)
}
// 依据裁剪后的实际音频向本机 WhisperX 请求逐词时间；有原文用 align，无原文才用 transcribe。
func requestTimedAudioCaptions(ctx context.Context, path, text, dir, kind string, index int, start, duration, offset float64) ([]compositionCaption, error) {
	base := strings.TrimRight(os.Getenv("WHISPERX_ALIGN_BASE_URL"), "/")
	if base == "" {
		return nil, errors.New("服务器未配置 WhisperX 字幕对齐服务")
	}
	wav := filepath.Join(dir, fmt.Sprintf("subtitle-%s-%03d.wav", kind, index))
	if err := runCompositionFFmpeg(ctx, []string{"-ss", strconv.FormatFloat(start, 'f', 4, 64), "-i", path, "-t", strconv.FormatFloat(duration, 'f', 4, 64), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav}, duration, func(float64) {}); err != nil {
		return nil, fmt.Errorf("字幕音频预处理失败：%w", err)
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	endpoint := "/v1/transcribe"
	if strings.TrimSpace(text) != "" {
		endpoint = "/v1/align"
		_ = writer.WriteField("text", strings.TrimSpace(text))
	}
	_ = writer.WriteField("language", "zh")
	part, err := writer.CreateFormFile("audio", filepath.Base(wav))
	if err == nil {
		var file *os.File
		file, err = os.Open(wav)
		if err == nil {
			_, err = io.Copy(part, file)
			_ = file.Close()
		}
	}
	if err != nil {
		return nil, err
	}
	_ = writer.Close()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+endpoint, &body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	target, err := url.Parse(base)
	if err != nil || (target.Hostname() != "127.0.0.1" && target.Hostname() != "localhost") {
		return nil, errors.New("WhisperX 对齐服务只允许配置为本机地址")
	}
	client := &http.Client{Timeout: 10 * time.Minute, Transport: &http.Transport{Proxy: nil}}
	response, err := client.Do(req)
	if err != nil {
		return nil, errors.New("WhisperX 字幕对齐服务不可用")
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("WhisperX 字幕处理失败 HTTP %d：%s", response.StatusCode, strings.TrimSpace(string(data)))
	}
	var result compositionAlignment
	if err = json.Unmarshal(data, &result); err != nil {
		return nil, errors.New("WhisperX 未返回有效字幕结果")
	}
	if len(result.Captions) == 0 {
		return nil, nil
	}
	for i := range result.Captions {
		result.Captions[i].Start += offset
		result.Captions[i].End += offset
	}
	return result.Captions, nil
}

func compositionASSTime(seconds float64) string {
	centiseconds := int(math.Round(math.Max(0, seconds) * 100))
	return fmt.Sprintf("%d:%02d:%02d.%02d", centiseconds/360000, centiseconds/6000%60, centiseconds/100%60, centiseconds%100)
}

func compositionSubtitleDisplayText(text string) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsPunct(r) {
			return ' '
		}
		return r
	}, text)
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for i, line := range lines {
		lines[i] = strings.Join(strings.Fields(line), " ")
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func writeCompositionASS(path string, captions []compositionCaption, width, height int, size string) error {
	scale := 1.0
	switch size {
	case "small":
		scale = 0.85
	case "large":
		scale = 1.2
	}
	fontSize := int(math.Round(float64(min(width, height)) * 0.052 * scale))
	marginV := int(math.Round(float64(height) * 0.075))
	var content strings.Builder
	fmt.Fprintf(&content, "[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Noto Sans CJK SC,%d,&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,60,60,%d,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n", width, height, fontSize, marginV)
	for _, caption := range captions {
		text := strings.NewReplacer("\\", "\\\\", "{", "\\{", "}", "\\}", "\r", " ", "\n", "\\N").Replace(compositionSubtitleDisplayText(caption.Text))
		if text != "" && caption.End > caption.Start {
			fmt.Fprintf(&content, "Dialogue: 0,%s,%s,Default,,0,0,0,,%s\n", compositionASSTime(caption.Start), compositionASSTime(caption.End), text)
		}
	}
	return os.WriteFile(path, []byte(content.String()), 0600)
}

	// 编码器只接收临时目录内的本地路径；远程对象通过 SSRF 安全客户端下载并限制大小。
func renderComposition(ctx context.Context, plan model.CompositionPlan, dir string, progress func(int, string)) (string, float64, error) {
	if err := ValidateCompositionPlan(&plan); err != nil {
		return "", 0, err
	}
	w, h := compositionDimensions(plan)
	f := func(n float64) string { return strconv.FormatFloat(n, 'f', 4, 64) }
	total, totalBytes := float64(0), int64(0)
	var captions []compositionCaption
	var concat strings.Builder
	cache := map[string]string{}
	load := func(source string) (string, error) {
		if path, ok := cache[source]; ok {
			return path, nil
		}
		path := filepath.Join(dir, fmt.Sprintf("source-%03d", len(cache)))
		n, err := downloadCompositionMedia(ctx, source, path)
		totalBytes += n
		if totalBytes > 2<<30 {
			return "", errors.New("本次合成素材总量超过 2 GB")
		}
		if err == nil {
			cache[source] = path
		}
		return path, err
	}
	for i, clip := range plan.Clips {
		clipOffset := total
		base := 3 + i*75/len(plan.Clips)
		span := 75 / len(plan.Clips)
		stage := fmt.Sprintf("处理镜头 %d/%d", i+1, len(plan.Clips))
		progress(base, stage)
		path, err := load(clip.URL)
		if err != nil {
			return "", 0, fmt.Errorf("镜头 %d：%w", i+1, err)
		}
		duration, video, audio, err := probeCompositionMedia(ctx, path)
		if err != nil {
			return "", 0, err
		}
		if !video {
			return "", 0, errors.New("镜头素材中没有视频轨")
		}
		duration, err = compositionTrimDuration(duration, clip.Start, clip.End)
		if err != nil {
			return "", 0, fmt.Errorf("镜头 %d：%w", i+1, err)
		}
		// 每段裁剪时长向上对齐到 30fps，避免视频帧数与音频边界产生累计偏差。
		duration = math.Ceil(duration*30) / 30
		if plan.BurnSubtitles && clip.Subtitle && audio && clip.Volume > 0 {
			stage = fmt.Sprintf("处理镜头字幕 %d/%d", i+1, len(plan.Clips))
			progress(base, stage)
			var clipCaptions []compositionCaption
			if strings.TrimSpace(clip.Text) != "" {
				clipCaptions, err = alignCompositionAudio(ctx, path, clip.Text, dir, 1000+i, clip.Start, duration, clipOffset)
			} else {
				clipCaptions, err = transcribeCompositionVideo(ctx, path, dir, i, clip.Start, duration, clipOffset)
			}
			if err != nil {
				return "", 0, fmt.Errorf("镜头 %d 字幕：%w", i+1, err)
			}
			captions = append(captions, clipCaptions...)
		}
		total += duration
		if total > 1800 {
			return "", 0, errors.New("成片时长不能超过 30 分钟")
		}
		out := filepath.Join(dir, fmt.Sprintf("clip-%03d.mp4", i))
		args := []string{"-ss", f(clip.Start), "-i", path}
		if !audio {
			args = append(args, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo")
		}
		args = append(args, "-map", "0:v:0")
		if audio {
			args = append(args, "-map", "0:a:0")
		} else {
			args = append(args, "-map", "1:a:0")
		}
		vf := fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=0.04", w, h, w, h)
		args = append(args, "-vf", vf, "-af", "aresample=48000,apad,volume="+f(clip.Volume), "-t", f(duration), "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", out)
		if err = runCompositionFFmpeg(ctx, args, duration, func(r float64) { progress(base+int(r*float64(span)), stage) }); err != nil {
			return "", 0, err
		}
		fmt.Fprintf(&concat, "file 'clip-%03d.mp4'\n", i)
	}
	manifest := filepath.Join(dir, "concat.txt")
	if err := os.WriteFile(manifest, []byte(concat.String()), 0600); err != nil {
		return "", 0, err
	}
	joined := filepath.Join(dir, "joined.mp4")
	progress(80, "拼接镜头")
	if err := runCompositionFFmpeg(ctx, []string{"-f", "concat", "-safe", "1", "-i", manifest, "-c", "copy", "-movflags", "+faststart", joined}, total, func(r float64) { progress(80+int(4*r), "拼接镜头") }); err != nil {
		return "", 0, err
	}
	output := joined
	if len(plan.Audio) > 0 {
		progress(85, "混合音轨")
		args := []string{"-i", joined}
		filters := []string{"[0:a]asetpts=PTS-STARTPTS[base]"}
		labels := "[base]"
		for i, audio := range plan.Audio {
			if audio.Offset >= total {
				return "", 0, fmt.Errorf("音轨 %d 的起始位置超出成片", i+1)
			}
			path, err := load(audio.URL)
			if err != nil {
				return "", 0, err
			}
			duration, _, hasAudio, err := probeCompositionMedia(ctx, path)
			if err != nil {
				return "", 0, err
			}
			if !hasAudio {
				return "", 0, errors.New("配音素材中没有音轨")
			}
			duration, err = compositionTrimDuration(duration, audio.Start, audio.End)
			if err != nil {
				return "", 0, err
			}
			if plan.BurnSubtitles && strings.TrimSpace(audio.Text) != "" {
				progress(85, fmt.Sprintf("对齐字幕 %d/%d", i+1, len(plan.Audio)))
				aligned, alignErr := alignCompositionAudio(ctx, path, audio.Text, dir, i, audio.Start, duration, audio.Offset)
				if alignErr != nil {
					return "", 0, fmt.Errorf("音轨 %d：%w", i+1, alignErr)
				}
				for _, caption := range aligned {
					if caption.Start < total {
						caption.End = math.Min(caption.End, total)
						captions = append(captions, caption)
					}
				}
			}
			args = append(args, "-i", path)
			label := fmt.Sprintf("a%d", i)
			filters = append(filters, fmt.Sprintf("[%d:a]atrim=start=%s:duration=%s,asetpts=PTS-STARTPTS,aresample=48000,volume=%s,adelay=%d:all=1[%s]", i+1, f(audio.Start), f(duration), f(audio.Volume), int64(audio.Offset*1000), label))
			labels += "[" + label + "]"
		}
		filters = append(filters, fmt.Sprintf("%samix=inputs=%d:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95:level=0[outa]", labels, len(plan.Audio)+1))
		output = filepath.Join(dir, "composition.mp4")
		args = append(args, "-filter_complex", strings.Join(filters, ";"), "-map", "0:v:0", "-map", "[outa]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", f(total), "-movflags", "+faststart", output)
		if err := runCompositionFFmpeg(ctx, args, total, func(r float64) { progress(85+int(9*r), "混合音轨") }); err != nil {
			return "", 0, err
		}
	}
	if len(captions) > 0 {
		progress(94, "烧录字幕")
		sort.SliceStable(captions, func(i, j int) bool { return captions[i].Start < captions[j].Start })
		ass := filepath.Join(dir, "subtitles.ass")
		if err := writeCompositionASS(ass, captions, w, h, plan.SubtitleSize); err != nil {
			return "", 0, err
		}
		subtitled := filepath.Join(dir, "composition-subtitled.mp4")
		args := []string{"-i", output, "-vf", "ass=" + filepath.ToSlash(ass), "-map", "0:v:0", "-map", "0:a:0", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", subtitled}
		if err := runCompositionFFmpeg(ctx, args, total, func(r float64) { progress(94+int(2*r), "烧录字幕") }); err != nil {
			return "", 0, err
		}
		output = subtitled
	}
	info, err := os.Stat(output)
	if err != nil {
		return "", 0, err
	}
	if info.Size() > compositionMaxFile {
		return "", 0, errors.New("成片超过 512 MB，请缩短时长或降低分辨率")
	}
	return output, total, nil
}

type compositionLogTail struct{ bytes.Buffer }

func (b *compositionLogTail) Write(p []byte) (int, error) {
	n := len(p)
	if n > 4096 {
		p = p[n-4096:]
	}
	if b.Len()+len(p) > 8192 {
		b.Reset()
	}
	_, err := b.Buffer.Write(p)
	return n, err
}

func runCompositionFFmpeg(ctx context.Context, args []string, duration float64, onProgress func(float64)) error {
	args = append([]string{"-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-filter_threads", "2", "-filter_complex_threads", "2", "-progress", "pipe:1", "-nostats"}, args...)
	cmd := exec.CommandContext(ctx, compositionBinary("ffmpeg"), args...)
	var stderr compositionLogTail
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err = cmd.Start(); err != nil {
		return errors.New("启动 FFmpeg 失败")
	}
	scanner := bufio.NewScanner(stdout)
	last := -1
	for scanner.Scan() {
		key, value, ok := strings.Cut(scanner.Text(), "=")
		if ok && key == "out_time_us" {
			us, _ := strconv.ParseFloat(value, 64)
			ratio := math.Max(0, math.Min(1, us/1e6/duration))
			percent := int(ratio * 100)
			if percent != last {
				last = percent
				onProgress(ratio)
			}
		}
	}
	if err = cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("FFmpeg 合成失败：%s", strings.TrimSpace(stderr.String()))
	}
	return scanner.Err()
}
