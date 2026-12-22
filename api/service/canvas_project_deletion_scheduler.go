// 文件职责：每天清理已软删除且超过保留期的画布项目，同时保留短期墓碑供旧页面识别冲突。
package service

import (
	"log"
	"sync"
	"time"

	"github.com/robfig/cron/v3"
	"github.com/tigerowo/infinite-canvas/repository"
)

const canvasProjectCleanupCron = "0 3 * * *"

var (
	canvasProjectCron     *cron.Cron
	canvasProjectCronOnce sync.Once
)

func StartCanvasProjectCleanupScheduler() {
	canvasProjectCronOnce.Do(func() {
		canvasProjectCron = cron.New()
		if _, err := canvasProjectCron.AddFunc(
			canvasProjectCleanupCron,
			cleanupExpiredCanvasProjects,
		); err != nil {
			log.Printf(
				"add canvas project cleanup cron failed err=%v",
				err,
			)
			return
		}
		canvasProjectCron.Start()
	})

	cleanupExpiredCanvasProjects()
}

// 先保留墓碑 7 天供旧页面识别冲突，再物理清理已删除项目及历史快照。
func cleanupExpiredCanvasProjects() {
	if err := repository.CleanupDeletedCanvasProjects(
		time.Now().UTC().
			Add(-7 * 24 * time.Hour).
			Format(time.RFC3339Nano),
	); err != nil {
		log.Printf(
			"cleanup canvas projects failed err=%v",
			err,
		)
	}
}
