package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"time"
)

type comfyQueue struct {
	Running [][]any `json:"queue_running"`
	Pending [][]any `json:"queue_pending"`
}

func queueHasPrompt(items [][]any, promptID string) bool {
	for _, item := range items {
		if len(item) > 1 && stringValue(item[1]) == promptID { return true }
	}
	return false
}

func readComfyQueue(ctx context.Context, comfy string) (comfyQueue, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var queue comfyQueue
	err := requestComfyJSONContext(ctx, http.MethodGet, comfy+"/queue", nil, &queue)
	return queue, err
}

// Always target a single prompt. Never clear the queue or send a global interrupt.
func cancelComfyPrompt(ctx context.Context, comfy, promptID string) error {
	if promptID == "" { return nil }
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	queue, err := readComfyQueue(ctx, comfy)
	if err != nil { return err }
	if !queueHasPrompt(queue.Pending, promptID) && !queueHasPrompt(queue.Running, promptID) { return nil }
	if err := requestComfyJSONContext(ctx, http.MethodPost, comfy+"/queue", jsonMap{"delete": []string{promptID}}, nil); err != nil { return err }
	// Re-read after deleting: a pending prompt may have started in between.
	queue, err = readComfyQueue(ctx, comfy)
	if err != nil { return err }
	if queueHasPrompt(queue.Running, promptID) {
		if err := requestComfyJSONContext(ctx, http.MethodPost, comfy+"/interrupt", jsonMap{"prompt_id": promptID}, nil); err != nil { return err }
	}
	queue, err = readComfyQueue(ctx, comfy)
	if err != nil { return err }
	if queueHasPrompt(queue.Running, promptID) || queueHasPrompt(queue.Pending, promptID) { return errors.New("等待 ComfyUI 释放视频任务") }
	return nil
}

func stopComfyVideoJob(options bridgeOptions, store *recoveryStore, job durableJob, remove bool) {
	if job.Request.Kind != "video" { return }
	for {
		if err := cancelComfyPrompt(context.Background(), options.Comfy, job.PromptID); err != nil {
			fmt.Fprintf(os.Stderr, "视频任务 %s 取消尚未完成，保留恢复记录并重试：%v\n", job.Request.ID, err)
			time.Sleep(5*time.Second)
			continue
		}
		if remove {
			if err := store.removeJob(job.Request.ID); err != nil { fmt.Fprintf(os.Stderr, "清理已停止视频任务 %s 失败：%v\n", job.Request.ID, err) }
		}
		return
	}
}
