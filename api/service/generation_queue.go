// 文件职责：维护通用生成任务队列，按渠道隔离并发，负责领取、续租、执行、退避重试和终态更新。
package service

import (
	"context"
	"encoding/json"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const generationQueueLease = 30 * time.Minute

type GenerationExecutionResult struct {
	Status     string
	Retry      bool
	RetryAfter time.Duration
	Error      string
}

type GenerationJobExecutor func(context.Context, model.GenerationJob, model.GenerationPayload) GenerationExecutionResult

var (
	generationQueueOnce sync.Once
	generationQueueWake = make(chan struct{}, 1)
	generationExecutor  GenerationJobExecutor
	generationExecutorMu sync.RWMutex
)

// 为系统、内置 SoulX 或用户自有渠道生成不同并发隔离键，防止彼此占用错误的额度槽。
func NewGenerationJob(kind, taskID, userID string, channel model.ModelChannel, userChannelID string, payload model.GenerationPayload, modelIDs ...string) (model.GenerationJob, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return model.GenerationJob{}, err
	}
	current := time.Now().UTC().Format(time.RFC3339Nano)
	concurrency := channel.Concurrency
	if concurrency < 1 {
		concurrency = 2
	}
	channelKey := "system:" + strings.TrimSpace(channel.ID)
	if strings.TrimSpace(channel.ID) == SoulXSingerChannelID {
		channelKey = "builtin:" + SoulXSingerChannelID
	}
	if strings.TrimSpace(userChannelID) != "" {
		channelKey = "user:" + strings.TrimSpace(userID) + ":" + strings.TrimSpace(userChannelID)
	}
	modelID := ""
	if len(modelIDs) > 0 { modelID = strings.TrimSpace(modelIDs[0]) }
	return model.GenerationJob{
		ID: "generation-job-" + uuid.NewString(), Kind: kind, TaskID: taskID, UserID: userID, ChannelKey: channelKey,
		ModelID: modelID, ModelConcurrency: channel.ModelConcurrency[modelID],
		ChannelConcurrency: concurrency, Status: "queued", Payload: raw, MaxAttempts: 5, AvailableAt: current, CreatedAt: current, UpdatedAt: current,
	}, nil
}

func StartGenerationQueueWorker(executor GenerationJobExecutor) {
	if executor == nil {
		return
	}
	generationExecutorMu.Lock()
	generationExecutor = executor
	generationExecutorMu.Unlock()
	generationQueueOnce.Do(func() { go runGenerationQueueWorker() })
	WakeGenerationQueue()
}

func WakeGenerationQueue() {
	select {
	case generationQueueWake <- struct{}{}:
	default:
	}
}

// worker 持续领取受并发上限约束的任务；唤醒信号可合并，定时轮询负责兜底发现新任务。
func runGenerationQueueWorker() {
	workerID := "api-" + uuid.NewString()
	for {
		select {
		case <-generationQueueWake:
		case <-time.After(2 * time.Second):
		}
		for {
			current := time.Now().UTC()
			jobs, err := repository.ClaimGenerationJobs(workerID, current.Format(time.RFC3339Nano), current.Add(generationQueueLease).Format(time.RFC3339Nano), 16)
			if err != nil {
				log.Printf("claim generation jobs failed: %v", err)
				break
			}
			if len(jobs) == 0 {
				break
			}
			for _, job := range jobs {
				go executeGenerationJob(workerID, job)
			}
			if len(jobs) < 16 {
				break
			}
		}
	}
}

// 执行期间单独续租；租约丢失后 repository 会拒绝旧 worker 更新队列状态。
func executeGenerationJob(workerID string, job model.GenerationJob) {
	var payload model.GenerationPayload
	if err := json.Unmarshal(job.Payload, &payload); err != nil {
		finishGenerationJob(workerID, job, GenerationExecutionResult{Status: "failed", Error: "任务参数损坏：" + err.Error()})
		return
	}
	generationExecutorMu.RLock()
	executor := generationExecutor
	generationExecutorMu.RUnlock()
	if executor == nil {
		finishGenerationJob(workerID, job, GenerationExecutionResult{Retry: true, Error: "任务执行器未启动"})
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	defer close(done)
	go renewGenerationJobLease(ctx, done, workerID, job.ID)
	result := executor(ctx, job, payload)
	finishGenerationJob(workerID, job, result)
}

func renewGenerationJobLease(ctx context.Context, done <-chan struct{}, workerID, jobID string) {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-done:
			return
		case current := <-ticker.C:
			ok, err := repository.RenewGenerationJobLease(jobID, workerID, current.UTC().Add(generationQueueLease).Format(time.RFC3339Nano), current.UTC().Format(time.RFC3339Nano))
			if err != nil || !ok {
				return
			}
		}
	}
}

// 可重试失败按退避时间重新入队并重置业务任务；超过最大次数后进入终态，不再重复扣费/提交。
func finishGenerationJob(workerID string, job model.GenerationJob, result GenerationExecutionResult) {
	current := time.Now().UTC()
	attempts := job.Attempts
	status := strings.TrimSpace(result.Status)
	availableAt := ""
	retryDelay := time.Duration(0)
	if result.Retry && attempts+1 < job.MaxAttempts {
		attempts++
		status = "queued"
		delay := result.RetryAfter
		if delay <= 0 {
			delay = time.Duration(1<<min(attempts, 6)) * time.Second
		}
		retryDelay = delay
		availableAt = current.Add(delay).Format(time.RFC3339Nano)
		_ = repository.RequeueGenerationTask(job.Kind, job.TaskID, current.Format(time.RFC3339Nano), result.Error)
	} else if status == "" {
		status = "completed"
	}
	if err := repository.FinishGenerationJob(job.ID, workerID, status, current.Format(time.RFC3339Nano), result.Error, attempts, availableAt); err != nil {
		log.Printf("finish generation job failed id=%s err=%v", job.ID, err)
	}
	if status == "queued" {
		time.AfterFunc(retryDelay, WakeGenerationQueue)
	} else {
		WakeGenerationQueue()
	}
}

