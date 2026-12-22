# Infinite Canvas API

Infinite Canvas 的独立 Go API 服务。本项目只包含后端业务、数据库访问和 HTTP 接口，不包含 Web 或本地 Agent 源码。

## 开发

1. 编辑项目根目录唯一的 `.env`，配置数据库与服务端口。
2. 启动服务：`go run .`
3. 默认由 Web 项目通过 `API_BASE_URL` 连接本服务。

## 验证

```sh
go test ./...
go build ./...
```

## 相关项目

- Web：`tigerowo-infinite-canvas-web`
- 本地 Agent：`tigerowo-canvas-agent`
- ComfyUI 节点池 Bridge：`tigerowo-infinite-canvas-comfyui`
