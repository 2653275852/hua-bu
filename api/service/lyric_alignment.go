// 文件职责：API 业务规则与流程，负责歌词、对齐相关逻辑。

package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
	"io"
	"log"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

type LyricAlignmentInput struct {
	Source       string  `json:"source"`
	Lyrics       string  `json:"lyrics"`
	StartSeconds float64 `json:"startSeconds"`
	EndSeconds   float64 `json:"endSeconds"`
}
type LyricAlignmentResult struct {
	Captions           []compositionCaption  `json:"captions"`
	Reference          UploadedStorageObject `json:"reference"`
	SourceStartSeconds float64               `json:"sourceStartSeconds"`
	SourceEndSeconds   float64               `json:"sourceEndSeconds"`
	DurationSeconds    float64               `json:"durationSeconds"`
	TextSource         string                `json:"textSource"`
	AudioPurpose       string                `json:"audioPurpose"`
	Warnings           []string              `json:"warnings"`
}
type LyricAlignmentResponse struct {
	ID     string                `json:"id"`
	Status string                `json:"status"`
	Error  string                `json:"error,omitempty"`
	Result *LyricAlignmentResult `json:"result,omitempty"`
}

var lyricSubmitMu sync.Mutex
var lyricWorkerOnce sync.Once

func validateLyricAlignmentInput(in LyricAlignmentInput) error {
	if in.Source == "" || len(in.Source) > 4096 {
		return errors.New("请选择当前账号已上传的参考音频")
	}
	if utf8.RuneCountInString(in.Lyrics) > 5000 {
		return errors.New("每次对齐最多5000字唱词，请按唱句分段")
	}
	if math.IsNaN(in.StartSeconds) || math.IsNaN(in.EndSeconds) || math.IsInf(in.StartSeconds, 0) || math.IsInf(in.EndSeconds, 0) || in.StartSeconds < 0 || in.StartSeconds >= 1800 || in.EndSeconds < 0 || in.EndSeconds > 1800 || (in.EndSeconds > 0 && in.EndSeconds <= in.StartSeconds) {
		return errors.New("参考音频区间无效；结束0表示音频末尾，最长30分钟")
	}
	return nil
}
func ownedLyricAudio(userID, source string) (model.StorageObject, error) {
	if strings.HasPrefix(source, "server:") {
		o, e := repository.GetStorageObject(strings.TrimPrefix(source, "server:"))
		if e != nil {
			return o, errors.New("参考音频不存在")
		}
		if o.CreatedBy != userID || o.DeletedAt != "" || !strings.HasPrefix(o.MimeType, "audio/") {
			return o, errors.New("无权读取该参考音频或素材类型不正确")
		}
		return o, nil
	}
	o, found, e := repository.FindUserStoredMedia(userID, source)
	if e != nil {
		return o, e
	}
	if !found || !strings.HasPrefix(o.MimeType, "audio/") {
		return o, errors.New("请选择当前账号已归档的音频")
	}
	return o, nil
}
func lyricResponse(t model.LyricAlignmentTask) LyricAlignmentResponse {
	r := LyricAlignmentResponse{ID: t.ID, Status: t.Status, Error: t.Error}
	if t.Status == "completed" {
		var result LyricAlignmentResult
		if json.Unmarshal([]byte(t.ResultJSON), &result) == nil {
			r.Result = &result
		}
	}
	return r
}
func CreateLyricAlignment(ctx context.Context, in LyricAlignmentInput) (LyricAlignmentResponse, error) {
	user, ok := UserFromContext(ctx)
	if !ok {
		return LyricAlignmentResponse{}, errors.New("请先登录")
	}
	if e := validateLyricAlignmentInput(in); e != nil {
		return LyricAlignmentResponse{}, e
	}
	o, e := ownedLyricAudio(user.ID, in.Source)
	if e != nil {
		return LyricAlignmentResponse{}, e
	}
	if o.Bytes <= 0 || o.Bytes > 128<<20 {
		return LyricAlignmentResponse{}, errors.New("参考音频须非空且不超过128MB")
	}
	if o.MediaDurationMs > 0 {
		if _, e = compositionTrimDuration(float64(o.MediaDurationMs)/1000, in.StartSeconds, in.EndSeconds); e != nil {
			return LyricAlignmentResponse{}, e
		}
	}
	in.Source = "server:" + o.ID
	in.Lyrics = strings.TrimSpace(strings.ReplaceAll(in.Lyrics, "\r\n", "\n"))
	raw, _ := json.Marshal(in)
	// 音频对象摘要与规范化请求共同组成幂等键，避免同一用户重复提交相同片段时重复识别。
	sum := sha256.Sum256(append([]byte("singing-v1|"+o.SHA256+"|"), raw...))
	hash := hex.EncodeToString(sum[:])
	lyricSubmitMu.Lock()
	defer lyricSubmitMu.Unlock()
	prior, found, e := repository.FindLyricAlignmentTask(user.ID, hash)
	if e != nil {
		return LyricAlignmentResponse{}, e
	}
	if found {
		if prior.Status == "completed" && prior.ResultObjectID != "" {
			// 归档片段可能已被用户删除；返回缓存结果前重新确认其仍可访问。
			if _, err := ownedLyricAudio(user.ID, "server:"+prior.ResultObjectID); err != nil {
				_ = repository.UpdateLyricAlignmentTask(prior.ID, map[string]any{"status": "failed", "error": "参考片段已删除，重新提取", "updated_at": now()})
				found = false
			}
		}
	}
	if found {
		return lyricResponse(prior), nil
	}
	t := model.LyricAlignmentTask{ID: "lyrics-" + uuid.NewString(), UserID: user.ID, SourceObjectID: o.ID, InputHash: hash, InputJSON: string(raw), Status: "queued", CreatedAt: now(), UpdatedAt: now()}
	e = repository.CreateLyricAlignmentTask(t)
	return lyricResponse(t), e
}
func GetLyricAlignment(userID, id string) (LyricAlignmentResponse, error) {
	t, e := repository.GetLyricAlignmentTask(userID, id)
	return lyricResponse(t), e
}
func markSingingReferences(userID string, input WorkflowRunInput) error {
	if input.VideoDialogue == nil || input.VideoDialogue.Mode != "singing" {
		return nil
	}
	byNode := map[string]VideoPromptReference{}
	for _, r := range input.ReferenceBindings {
		if r.Kind == "audio" {
			byNode[r.NodeID] = r
		}
	}
	for _, s := range input.VideoDialogue.Speakers {
		ref, ok := byNode[s.AudioNodeID]
		if !ok || ref.Index < 1 || ref.Index > len(input.ReferenceAudios) {
			continue
		}
		o, found, e := repository.FindUserStoredMedia(userID, input.ReferenceAudios[ref.Index-1])
		if e != nil {
			return e
		}
		if !found {
			continue
		}
		sum := sha256.Sum256([]byte(userID + "|" + o.ID))
		id := "singing-ref-" + hex.EncodeToString(sum[:24])
		if e = repository.MarkSingingReferenceObject(model.LyricAlignmentTask{ID: id, UserID: userID, SourceObjectID: o.ID, Status: "reference", CreatedAt: now(), UpdatedAt: now()}); e != nil {
			return e
		}
	}
	return nil
}
func StartLyricAlignmentWorker() {
	lyricWorkerOnce.Do(func() {
		// 进程重启后将中断中的任务恢复为可重试状态，并确保本进程只启动一个消费循环。
		if e := repository.InterruptLyricAlignmentTasks(); e != nil {
			log.Printf("lyric recovery: %v", e)
		}
		go func() {
			for {
				t, e := repository.NextLyricAlignmentTask()
				if e != nil {
					time.Sleep(time.Second)
					continue
				}
				func() {
					defer func() {
						if r := recover(); r != nil {
							_ = repository.UpdateLyricAlignmentTask(t.ID, map[string]any{"status": "failed", "error": "唱词处理异常，可重试；原音频未修改", "updated_at": now()})
						}
					}()
					runLyricAlignment(t)
				}()
			}
		}()
	})
}
func lyricComparable(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, s)
}
func validateLyricCaptions(c []compositionCaption, lyrics string, duration float64) error {
	if len(c) == 0 || len(c) > 1000 {
		return errors.New("未得到有效唱词时间；请提供准确歌词或较短清唱片段后重试")
	}
	end := -1.0
	text := ""
	for i, x := range c {
		if math.IsNaN(x.Start) || math.IsNaN(x.End) || math.IsInf(x.Start, 0) || math.IsInf(x.End, 0) || x.Start < 0 || x.End <= x.Start || x.Start < end || x.End > duration+0.05 || strings.TrimSpace(x.Text) == "" {
			return fmt.Errorf("第%d句唱词对齐时间无效，请检查该句，不会平均分配时间", i+1)
		}
		end = x.End
		text += x.Text
	}
	// 时间戳只有在识别文本完整对应用户歌词时才可用，不能用均分时间掩盖漏词或改词。
	if strings.TrimSpace(lyrics) != "" && lyricComparable(text) != lyricComparable(lyrics) {
		return errors.New("对齐结果未完整保留输入歌词，请检查原文或分段重试；未自动改写唱词")
	}
	return nil
}
func runLyricAlignment(t model.LyricAlignmentTask) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Minute)
	defer cancel()
	_ = repository.UpdateLyricAlignmentTask(t.ID, map[string]any{"status": "processing", "updated_at": now()})
	result, err := performLyricAlignment(ctx, t)
	fields := map[string]any{"updated_at": now()}
	if err != nil {
		fields["status"] = "failed"
		fields["error"] = err.Error()
	} else {
		raw, _ := json.Marshal(result)
		fields["status"] = "completed"
		fields["result_json"] = string(raw)
		fields["result_object_id"] = result.Reference.ID
	}
	_ = repository.UpdateLyricAlignmentTask(t.ID, fields)
}
func performLyricAlignment(ctx context.Context, t model.LyricAlignmentTask) (LyricAlignmentResult, error) {
	var in LyricAlignmentInput
	var out LyricAlignmentResult
	if e := json.Unmarshal([]byte(t.InputJSON), &in); e != nil {
		return out, e
	}
	o, e := ownedLyricAudio(t.UserID, in.Source)
	if e != nil {
		return out, e
	}
	dir, e := os.MkdirTemp("", "canvas-lyrics-")
	if e != nil {
		return out, e
	}
	defer os.RemoveAll(dir)
	src := filepath.Join(dir, "source.audio")
	downloaded, e := DownloadStorageObject(o.ID, "")
	if e != nil {
		return out, e
	}
	defer downloaded.Stream.Close()
	f, e := os.Create(src)
	if e != nil {
		return out, e
	}
	n, e := io.Copy(f, io.LimitReader(downloaded.Stream, (128<<20)+1))
	_ = f.Close()
	if e != nil {
		return out, e
	}
	if n == 0 || n > 128<<20 {
		return out, errors.New("音频为空或超过128MB")
	}
	duration, _, hasAudio, e := probeCompositionMedia(ctx, src)
	if e != nil {
		return out, e
	}
	if !hasAudio || duration > 1800 {
		return out, errors.New("需要不超过30分钟的有效音频")
	}
	span, e := compositionTrimDuration(duration, in.StartSeconds, in.EndSeconds)
	if e != nil {
		return out, e
	}
	captions, e := requestTimedAudioCaptions(ctx, src, in.Lyrics, dir, "lyrics", 0, in.StartSeconds, span, 0)
	if e != nil {
		return out, e
	}
	if e = validateLyricCaptions(captions, in.Lyrics, span); e != nil {
		return out, e
	}
	ref := UploadedStorageObject{ID: o.ID, URL: o.PublicURL, StorageKey: "server:" + o.ID, Bytes: o.Bytes, MimeType: o.MimeType, MediaDurationMs: int64(math.Round(duration * 1000))}
	if in.StartSeconds > 0 || math.Abs(span-duration) > 0.05 {
		// 返回给视频节点的参考音频裁到与歌词时间轴相同的片段，避免模型拿整首音频重复对词。
		clip := filepath.Join(dir, "singing-reference.wav")
		if e = runCompositionFFmpeg(ctx, []string{"-ss", fmt.Sprint(in.StartSeconds), "-i", src, "-t", fmt.Sprint(span), "-vn", "-c:a", "pcm_s16le", clip}, span, func(float64) {}); e != nil {
			return out, e
		}
		data, e := os.ReadFile(clip)
		if e != nil {
			return out, e
		}
		userCtx, e := MediaArchiveUserContext(ctx, t.UserID)
		if e != nil {
			return out, e
		}
		ref, e = UploadStorageObject(userCtx, "singing-reference.wav", "audio/wav", data)
		if e != nil {
			return out, e
		}
	}
	source := "transcription"
	warnings := []string{"唱歌拖音和方言可能影响识别／对齐，请检查唱词时间；这里没有测量音高或调号。", "该音频只用于生视频参考，合成保留生成视频原声，不再将参考音频加入BGM或配音。"}
	if in.Lyrics != "" {
		source = "user_lyrics"
	} else {
		warnings = append(warnings, "唱词来自自动识别，请核对方言或不清晰内容。")
	}
	return LyricAlignmentResult{Captions: captions, Reference: ref, SourceStartSeconds: in.StartSeconds, SourceEndSeconds: in.StartSeconds + span, DurationSeconds: span, TextSource: source, AudioPurpose: "generation_reference", Warnings: warnings}, nil
}
