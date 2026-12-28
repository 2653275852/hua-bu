package main

import (
	"log"
	"net"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/handler"
	"github.com/tigerowo/infinite-canvas/router"
	"github.com/tigerowo/infinite-canvas/service"
)

// 先加载配置并完成默认数据初始化，再启动后台 worker 和 HTTP 服务，避免任务入口早于依赖可用。
func main() {
	if err := config.Load(); err != nil {
		log.Fatal(err)
	}
	if err := service.EnsureDefaultAdmin(); err != nil {
		log.Fatal(err)
	}
	if err := service.ReconcileSystemChannels(); err != nil {
		log.Fatal(err)
	}
	if err := service.EnsureDefaultAgentSkills(); err != nil {
		log.Fatal(err)
	}
	service.StartPromptSyncScheduler()
	service.StartCanvasProjectCleanupScheduler()
	handler.StartVideoTaskPoller()
	handler.StartGenerationQueueWorker()
	service.StartCompositionWorker()
	service.StartLyricAlignmentWorker()
	handler.StartEnterpriseMaterialAnalysisWorker()
	log.Fatal(router.New().Run(net.JoinHostPort(config.Cfg.BindAddress, config.Cfg.Port)))
}
