// 文件职责：统一处理画布图片、视频和音频任务的取消状态，关闭队列与本进程上游请求之间的竞态。
package service

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

var canvasTaskRuns sync.Map

type canvasTaskRun struct {
	cancel context.CancelFunc
}

func canvasTaskModel(kind string) (any, error) {
	switch kind {
	case "image":
		return &model.CanvasImageTask{}, nil
	case "video":
		return &model.VideoTask{}, nil
	case "audio":
		return &model.CanvasAudioTask{}, nil
	}
	return nil, errors.New("不支持的任务类型")
}

// worker 开始调用上游前再次查取消状态，关闭“停止请求先到、执行 goroutine 后注册”的竞态窗口。
func CanvasTaskContext(kind, userID, id string) (context.Context, func(), error) {
	task, err := canvasTaskModel(kind)
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	key := kind + ":" + userID + ":" + id
	run := &canvasTaskRun{cancel: cancel}
	canvasTaskRuns.Store(key, run)
	cleanup := func() {
		canvasTaskRuns.CompareAndDelete(key, run)
		cancel()
	}
	stopped, err := repository.CanvasTaskStopped(userID, id, task)
	if err != nil || stopped {
		cleanup()
		if err == nil {
			err = context.Canceled
		}
	}
	return ctx, cleanup, err
}

// 先持久化取消以阻止队列/Bridge 后续执行，再取消本进程中的请求上下文；未运行任务也可直接终止。
func StopCanvasTask(userID, kind, id string, workflow bool, source string) (bool, error) {
	source = strings.TrimSpace(source)
	if source == "" {
		source = "canvas"
	}
	if source != "canvas" && (kind != "video" || source != "video-workbench") {
		return false, errors.New("不支持的任务来源")
	}
	id = strings.TrimSpace(id)
	if id == "" {
		return false, errors.New("缺少任务 ID")
	}
	task, err := canvasTaskModel(kind)
	if err != nil {
		return false, err
	}
	current := time.Now().UTC()
	if workflow {
		id = workflowTaskID(userID, kind, id)
	} else if kind == "video" && strings.HasPrefix(id, "client_video_task_") {
		stamp := current.Format(time.RFC3339Nano)
		task = &model.VideoTask{ID: id, UserID: userID, Source: source, Status: "cancelled", CreatedAt: stamp, UpdatedAt: stamp, CompletedAt: stamp}
	}
	stopped, err := repository.StopCanvasTask(userID, id, source, task, current)
	if err != nil {
		return false, err
	}
	if stopped {
		if run, ok := canvasTaskRuns.Load(kind + ":" + userID + ":" + id); ok {
			run.(*canvasTaskRun).cancel()
		}
	}
	return stopped, nil
}
