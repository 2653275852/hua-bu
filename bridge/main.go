package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type jsonMap map[string]any

type bridgeOptions struct {
	Server        string              `json:"server"`
	Token         string              `json:"token"`
	Comfy         string              `json:"comfy"`
	ComfyPeers    []string            `json:"comfyPeers,omitempty"`
	Workers       []comfyWorkerConfig `json:"workers,omitempty"`
	WorkflowDir   string              `json:"workflowDir"`
	OutputAddress string              `json:"outputAddress,omitempty"`
	OutputBaseURL string              `json:"outputBaseUrl,omitempty"`
}

type comfyWorkerConfig struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	URL         string   `json:"url"`
	Enabled     bool     `json:"enabled"`
	WorkflowIDs []string `json:"workflowIds,omitempty"`
}

type managedWorker struct {
	config comfyWorkerConfig
	cancel context.CancelFunc
}

type workerManager struct {
	mu      sync.Mutex
	base    bridgeOptions
	store   *recoveryStore
	workers map[string]managedWorker
	configs []comfyWorkerConfig
}

type bridgeRequest struct {
	ID             string    `json:"id"`
	Kind           string    `json:"kind"`
	TaskID         string    `json:"taskId"`
	BridgeID       string    `json:"bridgeId"`
	Payload        jsonMap   `json:"payload"`
	LeaseToken     string    `json:"leaseToken"`
	LeaseExpiresAt time.Time `json:"leaseExpiresAt"`
	Checkpoint     jsonMap   `json:"checkpoint,omitempty"`
}

type bridgeResponseError struct {
	StatusCode int
	Message    string
}

func (err *bridgeResponseError) Error() string {
	return err.Message
}

var bridgeHTTP = &http.Client{Timeout: 70 * time.Second}
var comfyHTTP = &http.Client{Timeout: 10 * time.Minute}

func main() {
	if len(os.Args) >= 3 && os.Args[1] == "--import-config" {
		workflowDirectory := ""
		if len(os.Args) == 5 && os.Args[3] == "--workflow-dir" {
			workflowDirectory = os.Args[4]
		}
		if err := importBridgeOptions(os.Args[2], workflowDirectory); err != nil {
			fatal(err)
		}
		fmt.Println("配置已导入项目根目录唯一的 .env，未启动服务")
		return
	}
	options, err := parseOptions(os.Args[1:])
	if err != nil {
		fatal(err)
	}
	store, err := newRecoveryStore(options)
	if err != nil {
		fatal(fmt.Errorf("初始化 Bridge 本机恢复目录失败：%w", err))
	}
	if err := startOutputServer(options, store); err != nil {
		fatal(fmt.Errorf("启动 Bridge 本地结果服务失败：%w", err))
	}
	fmt.Printf("ComfyUI Bridge connecting to %s\n", options.Server)
	fmt.Printf("ComfyUI Bridge outputs available at http://%s\n", firstNonEmpty(options.OutputAddress, bridgeOutputAddress))
	prepareRecovery(store)
	go outboxLoop(options, store)
	manager := newWorkerManager(options, store)
	configs := options.Workers
	if configs == nil {
		configs = legacyWorkerConfigs(options)
	}
	manager.Apply(configs)
	go heartbeatLoop(options, manager)
	inspectLoop(options, manager)
}

func executeLoop(ctx context.Context, options bridgeOptions, store *recoveryStore, worker comfyWorkerConfig) {
	for {
		select {
		case <-ctx.Done():
			return
		default:
		}
		request, err := pollIdleRequest(ctx, options, store, worker)
		if err != nil {
			fmt.Fprintf(os.Stderr, "ComfyUI Bridge: %v\n", err)
		}
		if request != nil {
			executeDurableRequest(options, store, *request)
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(2500 * time.Millisecond):
		}
	}
}

func newWorkerManager(options bridgeOptions, store *recoveryStore) *workerManager {
	return &workerManager{base: options, store: store, workers: map[string]managedWorker{}}
}

func legacyWorkerConfigs(options bridgeOptions) []comfyWorkerConfig {
	configs := []comfyWorkerConfig{{ID: "default", Name: "默认运行卡", URL: options.Comfy, Enabled: true}}
	for index, endpoint := range options.ComfyPeers {
		configs = append(configs, comfyWorkerConfig{ID: fmt.Sprintf("peer-%d", index+1), Name: fmt.Sprintf("运行卡 %d", index+2), URL: endpoint, Enabled: true})
	}
	return configs
}

func (manager *workerManager) Apply(configs []comfyWorkerConfig) {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	normalized := make([]comfyWorkerConfig, 0, len(configs))
	allURLs := make([]string, 0, len(configs))
	for _, config := range configs {
		config.ID = strings.TrimSpace(config.ID)
		config.Name = strings.TrimSpace(config.Name)
		config.URL = strings.TrimRight(strings.TrimSpace(config.URL), "/")
		workflowIDs := make([]string, 0, len(config.WorkflowIDs))
		seenWorkflowIDs := map[string]bool{}
		for _, workflowID := range config.WorkflowIDs {
			workflowID = strings.TrimSpace(workflowID)
			if workflowID != "" && !seenWorkflowIDs[workflowID] {
				seenWorkflowIDs[workflowID] = true
				workflowIDs = append(workflowIDs, workflowID)
			}
		}
		config.WorkflowIDs = workflowIDs
		if config.ID == "" || config.Name == "" || validateHTTPURL(config.URL, "ComfyUI 地址") != nil {
			continue
		}
		normalized = append(normalized, config)
		allURLs = append(allURLs, config.URL)
	}
	manager.store.setAllowedBackends(allURLs)
	next := map[string]comfyWorkerConfig{}
	for _, config := range normalized {
		if config.Enabled {
			next[config.ID] = config
		}
	}
	for id, worker := range manager.workers {
		config, keep := next[id]
		if !keep || config.URL != worker.config.URL || strings.Join(config.WorkflowIDs, "|") != strings.Join(worker.config.WorkflowIDs, "|") {
			worker.cancel()
			delete(manager.workers, id)
		}
	}
	workerOptions := manager.optionsForURLs(allURLs)
	for id, config := range next {
		if _, exists := manager.workers[id]; exists {
			continue
		}
		ctx, cancel := context.WithCancel(context.Background())
		options := workerOptions
		options.Comfy = config.URL
		manager.workers[id] = managedWorker{config: config, cancel: cancel}
		go func(worker comfyWorkerConfig) {
			resumeDurableJobs(options, manager.store)
			executeLoop(ctx, options, manager.store, worker)
		}(config)
	}
	manager.configs = normalized
	persisted := manager.optionsForURLs(allURLs)
	persisted.Workers = normalized
	if err := saveBridgeOptions(persisted); err != nil {
		fmt.Fprintf(os.Stderr, "保存 ComfyUI 运行卡配置失败：%v\n", err)
	}
}

func (manager *workerManager) optionsForURLs(urls []string) bridgeOptions {
	options := manager.base
	if len(urls) > 0 {
		options.Comfy = urls[0]
		options.ComfyPeers = append([]string{}, urls[1:]...)
	}
	return options
}

func (manager *workerManager) Options() bridgeOptions {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	urls := make([]string, 0, len(manager.configs))
	for _, config := range manager.configs {
		urls = append(urls, config.URL)
	}
	return manager.optionsForURLs(urls)
}

func (manager *workerManager) Configs() []comfyWorkerConfig {
	manager.mu.Lock()
	defer manager.mu.Unlock()
	return append([]comfyWorkerConfig{}, manager.configs...)
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

func parseOptions(args []string) (bridgeOptions, error) {
	value := func(name string) string {
		for index, item := range args {
			if item == name && index+1 < len(args) {
				return strings.TrimSpace(args[index+1])
			}
		}
		return ""
	}
	options := bridgeOptions{}
	if persisted, err := loadBridgeOptions(); err != nil {
		return options, err
	} else if persisted != nil {
		options = *persisted
	}
	if raw := value("--server"); raw != "" {
		options.Server = strings.TrimRight(raw, "/")
	}
	if raw := value("--token"); raw != "" {
		options.Token = raw
	}
	if raw := value("--comfy"); raw != "" {
		options.Comfy = strings.TrimRight(raw, "/")
	}
	if raw := value("--workflow-dir"); raw != "" {
		options.WorkflowDir = raw
	}
	if raw := value("--output-address"); raw != "" {
		options.OutputAddress = raw
	}
	if raw := value("--output-base-url"); raw != "" {
		options.OutputBaseURL = strings.TrimRight(raw, "/")
	}
	if options.OutputBaseURL != "" && options.OutputBaseURL != "/api/comfy-outputs" {
		if err := validateHTTPURL(options.OutputBaseURL, "--output-base-url"); err != nil {
			return options, err
		}
	}
	if options.Comfy == "" {
		options.Comfy = "http://127.0.0.1:8188"
	}
	if raw := value("--comfy-peers"); raw != "" {
		options.ComfyPeers = strings.Split(raw, ",")
	}
	peers := options.ComfyPeers
	options.ComfyPeers = nil
	for _, endpoint := range peers {
		endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
		if err := validateHTTPURL(endpoint, "--comfy-peers"); err != nil {
			return options, err
		}
		if !comfyEndpointAllowed(options, endpoint) {
			options.ComfyPeers = append(options.ComfyPeers, endpoint)
		}
	}
	if options.Server == "" || options.Token == "" {
		return options, errors.New("请在项目根目录 .env 配置 COMFY_BRIDGE_SERVER 和 COMFY_BRIDGE_TOKEN，或首次使用网页生成的启动命令")
	}
	if err := validateHTTPURL(options.Comfy, "--comfy"); err != nil {
		return options, err
	}
	if err := validateHTTPURL(options.Server, "--server"); err != nil {
		return options, err
	}
	if err := saveBridgeOptions(options); err != nil {
		return options, fmt.Errorf("保存 Bridge 本机配置失败：%w", err)
	}
	return options, nil
}

func validateHTTPURL(value, label string) error {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil {
		return fmt.Errorf("%s 只支持不含账号密码的完整 HTTP/HTTPS 地址", label)
	}
	return nil
}

func pollRequest(
	options bridgeOptions,
	store *recoveryStore,
	queue string,
	worker *comfyWorkerConfig,
) (*bridgeRequest, error) {
	var data struct {
		Request             *bridgeRequest `json:"request"`
		CleanupAcknowledged bool           `json:"cleanupAcknowledged"`
	}
	query := url.Values{"queue": []string{queue}}
	if queue == "execute" {
		query.Set("wait", "0")
		if worker != nil {
			query.Set("workerId", worker.ID)
			for _, workflowID := range worker.WorkflowIDs {
				query.Add("workflowId", workflowID)
			}
		}
	}
	var cleanup *outboxItem
	if store != nil && queue == "execute" {
		for _, item := range loadRecoveryFiles[outboxItem](store.outboxDir) {
			if item.Acknowledged && !item.LeaseRejected {
				cleanup = &item
				query.Set("cleanupRequestId", item.RequestID)
				query.Set("cleanupLeaseToken", stringValue(item.Body["leaseToken"]))
				break
			}
		}
	}
	endpoint := options.Server + "/api/bridge/comfy/poll?" + query.Encode()
	if err := requestBridgeJSON(options, http.MethodGet, endpoint, nil, &data); err != nil {
		return nil, err
	}
	if cleanup != nil && data.CleanupAcknowledged {
		if err := store.removeOutboxLease(
			cleanup.RequestID,
			stringValue(cleanup.Body["leaseToken"]),
		); err != nil {
			return nil, err
		}
	}
	return data.Request, nil
}

func inspectLoop(options bridgeOptions, manager *workerManager) {
	for {
		request, err := pollRequest(options, nil, "inspect", nil)
		if err != nil {
			fmt.Fprintf(os.Stderr, "ComfyUI Bridge 工作流检查失败：%v\n", err)
			time.Sleep(2500 * time.Millisecond)
			continue
		}
		if request != nil {
			executeInspectRequest(manager.Options(), *request)
		}
	}
}

func executeInspectRequest(options bridgeOptions, request bridgeRequest) {
	completion := jsonMap{
		"requestId":  request.ID,
		"leaseToken": request.LeaseToken,
		"status":     "succeeded",
	}
	checkpoint := &promptCheckpoint{}
	leaseContext, cancelLease := context.WithCancel(context.Background())
	leaseDone := make(chan struct{})
	go renewLeaseLoop(
		leaseContext,
		options,
		request,
		checkpoint,
		func(error) { cancelLease() },
		leaseDone,
	)
	result, err := inspectWorkflow(leaseContext, options, request.Payload)
	cancelLease()
	<-leaseDone
	if err != nil {
		completion["status"] = "failed"
		completion["error"] = err.Error()
	} else {
		completion["result"] = result
	}
	if err := submitResultWithRetry(options, completion); err != nil {
		fmt.Fprintf(os.Stderr, "ComfyUI Bridge 结果回传失败（请求 %s）：%v\n", request.ID, err)
	}
}

func inspectWorkflow(ctx context.Context, options bridgeOptions, payload jsonMap) (jsonMap, error) {
	source, err := loadWorkflowSource(options, payload)
	if err != nil {
		return nil, err
	}
	workflow, err := normalizeWorkflow(ctx, options.Comfy, source)
	if err != nil {
		return nil, err
	}
	if !isComfyAPIWorkflow(workflow) {
		return nil, errors.New("未找到可执行的 ComfyUI API 节点")
	}
	result := jsonMap{
		"workflowJson": workflow,
		"fields":       discoverWorkflowFields(workflow, stringValue(payload["capability"])),
	}
	if graph := discoverWorkflowGraph(source); len(graph) > 0 {
		result["workflowGraph"] = graph
	}
	return result, nil
}

func runComfyRequestFromCheckpoint(
	ctx context.Context,
	options bridgeOptions,
	store *recoveryStore,
	payload jsonMap,
	promptID string,
	beforeSubmit func() error,
	onPromptID func(string) error,
	onQueueState func(string),
) (jsonMap, error) {
	mode := stringValue(payload["mode"])
	if mode == "" {
		mode = "image"
	}
	if promptID == "" {
		workflow, err := loadWorkflow(ctx, options, payload)
		if err != nil {
			return nil, err
		}
		fields := sliceValue(payload["workflowFields"])
		if len(fields) == 0 && !isH3WorkflowGraph(workflow) {
			fields = discoverWorkflowFields(workflow, mode)
			payload["workflowFields"] = fields
		}
		if err := validateWorkflowMediaInputs(fields, payload); err != nil {
			return nil, err
		}
		files, err := uploadReferences(ctx, store.references, options.Comfy, payload)
		if err != nil {
			return nil, err
		}
		if err := applyWorkflowFields(workflow, payload, files); err != nil {
			return nil, err
		}
		if err := applyH3Workflow(workflow, payload, files); err != nil {
			return nil, err
		}
		stripCanvasAnnotationNodes(workflow)
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if beforeSubmit != nil {
			if err := beforeSubmit(); err != nil {
				return nil, fmt.Errorf("保存 ComfyUI 提交状态失败：%w", err)
			}
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		promptID, err = submitPrompt(ctx, options.Comfy, workflow)
		if err != nil {
			return nil, err
		}
		if onPromptID != nil {
			if err := onPromptID(promptID); err != nil {
				return nil, fmt.Errorf("保存 ComfyUI prompt_id 失败：%w", err)
			}
		}
	}
	history, err := waitForHistoryContext(ctx, options.Comfy, promptID, mode == "video", onQueueState)
	if err != nil {
		return nil, err
	}
	return collectResultFromBackend(store, mode, history, options.Comfy)
}

func heartbeatLoop(options bridgeOptions, manager *workerManager) {
	heartbeat := func() {
		capabilities, err := bridgeCapabilities(manager.Options(), manager.Configs())
		if err != nil {
			fmt.Fprintf(os.Stderr, "ComfyUI Bridge 能力扫描失败：%v\n", err)
			return
		}
		var response struct {
			Workers []comfyWorkerConfig `json:"workers"`
		}
		if err := requestBridgeJSON(options, http.MethodPost, options.Server+"/api/bridge/comfy/heartbeat", jsonMap{"capabilities": capabilities}, &response); err != nil {
			fmt.Fprintf(os.Stderr, "ComfyUI Bridge 心跳失败：%v\n", err)
		} else if response.Workers != nil {
			manager.Apply(response.Workers)
		}
	}
	heartbeat()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		heartbeat()
	}
}

func bridgeCapabilities(options bridgeOptions, configs []comfyWorkerConfig) (jsonMap, error) {
	workflows, err := listWorkflowFiles(options)
	if err != nil {
		return nil, err
	}
	workers := make([]jsonMap, 0, len(configs))
	for _, config := range configs {
		workers = append(workers, jsonMap{"id": config.ID, "name": config.Name, "url": config.URL, "enabled": config.Enabled, "online": checkComfyUI(config.URL)})
	}
	return jsonMap{
		"comfyUrl":    options.Comfy,
		"workflowDir": workflowRoot(options),
		"comfyOnline": checkComfyUI(options.Comfy),
		"workflows":   workflows,
		"workers":     workers,
	}, nil
}

func workflowRoot(options bridgeOptions) string {
	root, _ := bridgeProjectDir()
	if filepath.IsAbs(options.WorkflowDir) {
		return options.WorkflowDir
	}
	return filepath.Join(root, firstNonEmpty(options.WorkflowDir, "workflows"))
}

func listWorkflowFiles(options bridgeOptions) ([]jsonMap, error) {
	root := workflowRoot(options)
	output := make([]jsonMap, 0)
	err := filepath.WalkDir(root, func(filePath string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			if errors.Is(walkErr, os.ErrNotExist) {
				return nil
			}
			return walkErr
		}
		if len(output) >= 500 || entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".json") || strings.HasSuffix(strings.ToLower(entry.Name()), ".config.json") {
			return nil
		}
		relative, _ := filepath.Rel(root, filePath)
		workflowID := filepath.ToSlash(relative)
		output = append(output, jsonMap{"workflowId": workflowID, "title": strings.TrimSuffix(workflowID, filepath.Ext(workflowID))})
		return nil
	})
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	sortWorkflowList(output)
	return output, nil
}

func isComfyAPIWorkflow(workflow jsonMap) bool {
	if len(workflow) == 0 {
		return false
	}
	for _, rawNode := range workflow {
		node, ok := mapValue(rawNode)
		if !ok || strings.TrimSpace(stringValue(node["class_type"])) == "" {
			continue
		}
		if _, ok := mapValue(node["inputs"]); ok {
			return true
		}
	}
	return false
}

func loadWorkflow(ctx context.Context, options bridgeOptions, payload jsonMap) (jsonMap, error) {
	source, err := loadWorkflowSource(options, payload)
	if err != nil {
		return nil, err
	}
	return normalizeWorkflow(ctx, options.Comfy, source)
}

func loadWorkflowSource(options bridgeOptions, payload jsonMap) (jsonMap, error) {
	if raw, ok := mapValue(payload["workflowJson"]); ok && len(raw) > 0 {
		return cloneMap(unwrapWorkflow(raw))
	}
	workflowID := strings.TrimSpace(stringValue(payload["workflowId"]))
	if workflowID == "" {
		return nil, errors.New("任务没有 workflowJson 或 workflowId")
	}
	if !strings.HasSuffix(strings.ToLower(workflowID), ".json") {
		workflowID += ".json"
	}
	root := workflowRoot(options)
	filePath, err := filepath.Abs(filepath.Join(root, filepath.FromSlash(workflowID)))
	if err != nil {
		return nil, err
	}
	rootAbs, _ := filepath.Abs(root)
	relative, err := filepath.Rel(rootAbs, filePath)
	if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) || filepath.IsAbs(relative) {
		return nil, errors.New("workflowId 路径不合法")
	}
	realRoot, err := filepath.EvalSymlinks(rootAbs)
	if err != nil {
		return nil, err
	}
	realFile, err := filepath.EvalSymlinks(filePath)
	if err != nil {
		return nil, err
	}
	realRelative, err := filepath.Rel(realRoot, realFile)
	if err != nil || realRelative == "." || realRelative == ".." || strings.HasPrefix(realRelative, ".."+string(filepath.Separator)) || filepath.IsAbs(realRelative) {
		return nil, errors.New("workflowId 不能指向 workflows 目录之外")
	}
	return readWorkflowFile(realFile)
}

func normalizeWorkflow(ctx context.Context, comfy string, source jsonMap) (jsonMap, error) {
	source = unwrapWorkflow(source)
	if len(sliceValue(source["nodes"])) == 0 {
		return cloneMap(source)
	}
	var objectInfo jsonMap
	if err := requestComfyJSONContext(ctx, http.MethodGet, strings.TrimRight(comfy, "/")+"/object_info", nil, &objectInfo); err != nil {
		return nil, fmt.Errorf("读取 ComfyUI 节点定义失败：%w", err)
	}
	converted, err := convertComfyCanvasWorkflow(source, objectInfo)
	if err != nil {
		return nil, err
	}
	return cloneMap(converted)
}

func readWorkflowFile(filePath string) (jsonMap, error) {
	data, err := os.ReadFile(filePath)
	if err != nil {
		return nil, err
	}
	var value jsonMap
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, err
	}
	return unwrapWorkflow(value), nil
}

func unwrapWorkflow(value jsonMap) jsonMap {
	current := value
	for index := 0; index < 3; index++ {
		if nested, ok := mapValue(firstValue(current["prompt"], current["workflow"])); ok {
			current = nested
			continue
		}
		if text := stringValue(firstValue(current["prompt"], current["workflow"])); text != "" {
			var nested jsonMap
			if json.Unmarshal([]byte(text), &nested) == nil {
				current = nested
				continue
			}
		}
		if raw, ok := mapValue(current["raw"]); ok {
			current = raw
			continue
		}
		break
	}
	return current
}

func submitPrompt(
	ctx context.Context,
	comfy string,
	workflow jsonMap,
) (string, error) {
	body := jsonMap{"prompt": workflow, "client_id": randomID()}
	var response jsonMap
	if err := requestComfyJSONContext(
		ctx,
		http.MethodPost,
		comfy+"/prompt",
		body,
		&response,
	); err != nil {
		return "", fmt.Errorf("ComfyUI 提交工作流失败：%w", err)
	}
	promptID := stringValue(response["prompt_id"])
	if promptID == "" {
		return "", errors.New("ComfyUI 未返回 prompt_id")
	}
	return promptID, nil
}

func waitForHistoryContext(
	ctx context.Context,
	comfy, promptID string,
	video bool,
	onQueueState func(string),
) (jsonMap, error) {
	deadline := time.Now().Add(time.Hour)
	emptyOutputPolls := 0
	for time.Now().Before(deadline) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if video {
			queue, err := readComfyQueue(ctx, comfy)
			state := ""
			if err == nil && queueHasPrompt(queue.Running, promptID) {
				state = "running"
			}
			if err == nil && queueHasPrompt(queue.Pending, promptID) {
				state = "queued"
				deadline = time.Now().Add(time.Hour)
			}
			if onQueueState != nil && state != "" {
				onQueueState(state)
			}
		}
		var payload jsonMap
		if err := requestComfyJSONContext(
			ctx,
			http.MethodGet,
			comfy+"/history/"+url.PathEscape(promptID),
			nil,
			&payload,
		); err == nil {
			if history, ok := mapValue(payload[promptID]); ok {
				completed, err := completedHistory(history)
				if err != nil {
					return nil, err
				}
				if completed {
					return history, nil
				}
				if historyCompletedWithoutOutputs(history) {
					emptyOutputPolls++
					if emptyOutputPolls >= 10 {
						return nil, errors.New("ComfyUI 工作流已完成，但没有返回可下载产物；请检查启用的输出节点")
					}
				} else {
					emptyOutputPolls = 0
				}
			}
		}
		timer := time.NewTimer(1500 * time.Millisecond)
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				<-timer.C
			}
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
	return nil, errors.New("ComfyUI 任务超时")
}

func historyCompletedWithoutOutputs(history jsonMap) bool {
	status, _ := mapValue(history["status"])
	statusText := strings.ToLower(firstNonEmpty(stringValue(status["status_str"]), stringValue(status["status"])))
	completed := boolValue(status["completed"]) || statusText == "success"
	outputs, _ := mapValue(history["outputs"])
	return completed && statusText == "success" && len(outputs) == 0
}

func completedHistory(history jsonMap) (bool, error) {
	status, _ := mapValue(history["status"])
	statusText := strings.ToLower(firstNonEmpty(stringValue(status["status_str"]), stringValue(status["status"])))
	completed := boolValue(status["completed"]) || statusText == "success" || statusText == "error" || statusText == "failed"
	outputs, _ := mapValue(history["outputs"])
	if len(outputs) > 0 && statusText == "" {
		return true, nil
	}
	if !completed {
		return false, nil
	}
	if statusText == "error" || statusText == "failed" {
		return false, errors.New(comfyExecutionErrorMessage(status))
	}
	// ComfyUI can publish status=success before persisting the output map.
	// Keep polling so a transient empty output is not reported as a failed task.
	if len(outputs) == 0 {
		return false, nil
	}
	return true, nil
}

// Keep execution details in server logs, never in the user-facing task error.
func comfyExecutionErrorMessage(status jsonMap) string {
	message := "视频生成失败，请稍后重试；若多次失败，请联系管理员检查工作流。"
	events, _ := status["messages"].([]any)
	for _, value := range events {
		event, ok := value.([]any)
		if !ok || len(event) < 2 || stringValue(event[0]) != "execution_error" {
			continue
		}
		detail, ok := mapValue(event[1])
		if !ok {
			continue
		}
		// Omit current_inputs/current_outputs: they can contain huge tensors and user content.
		fmt.Fprintf(os.Stderr, "ComfyUI execution_error: %s\n", stringValue(jsonMap{
			"prompt_id": detail["prompt_id"], "node_id": detail["node_id"],
			"node_type": detail["node_type"], "exception_type": detail["exception_type"],
			"exception_message": detail["exception_message"], "traceback": detail["traceback"],
		}))
		reason := strings.ToLower(stringValue(detail["exception_type"]) + " " + stringValue(detail["exception_message"]))
		if strings.Contains(reason, "outofmemoryerror") || strings.Contains(reason, "out of memory") {
			message = "显存不足，视频未能生成。请降低分辨率、缩短视频时长或减少参考素材后重试。"
		}
	}
	return message
}

func submitResultWithRetry(options bridgeOptions, body jsonMap) error {
	var last error
	for attempt := 0; attempt < 3; attempt++ {
		var acknowledged bool
		acknowledged, last = submitResult(options, body)
		if last == nil && acknowledged {
			return nil
		}
		if last == nil {
			last = errors.New("Bridge 服务尚未确认结果")
		}
		if leaseWasReplaced(last) {
			return last
		}
		if attempt < 2 {
			time.Sleep(time.Duration(attempt+1) * time.Second)
		}
	}
	return last
}

func requestBridgeJSON(options bridgeOptions, method, endpoint string, body any, target any) error {
	return requestBridgeJSONContext(
		context.Background(),
		options,
		method,
		endpoint,
		body,
		target,
	)
}

func requestBridgeJSONContext(
	ctx context.Context,
	options bridgeOptions,
	method, endpoint string,
	body any,
	target any,
) error {
	return requestJSONContext(ctx, bridgeHTTP, method, endpoint, body, target, func(request *http.Request) {
		request.Header.Set("Authorization", "Bearer "+options.Token)
	})
}

func requestComfyJSONContext(
	ctx context.Context,
	method, endpoint string,
	body any,
	target any,
) error {
	return requestJSONContext(ctx, comfyHTTP, method, endpoint, body, target, nil)
}

func requestJSONContext(
	ctx context.Context,
	client *http.Client,
	method, endpoint string,
	body any,
	target any,
	headers func(*http.Request),
) error {
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, endpoint, reader)
	if err != nil {
		return err
	}
	request.Header.Set("Accept", "application/json")
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if headers != nil {
		headers(request)
	}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	data, err := io.ReadAll(io.LimitReader(response.Body, (128<<20)+1))
	if err != nil {
		return err
	}
	if len(data) > 128<<20 {
		return errors.New("Bridge 服务响应超过 128MB")
	}
	if client == bridgeHTTP {
		var envelope struct {
			Code  any             `json:"code"`
			Data  json.RawMessage `json:"data"`
			Msg   string          `json:"msg"`
			Error string          `json:"error"`
		}
		if json.Unmarshal(data, &envelope) != nil {
			return fmt.Errorf("Bridge 服务返回非 JSON：HTTP %d", response.StatusCode)
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 || numberValue(envelope.Code) != 0 {
			return &bridgeResponseError{
				StatusCode: response.StatusCode,
				Message: firstNonEmpty(
					envelope.Msg,
					envelope.Error,
					fmt.Sprintf("Bridge 服务 HTTP %d", response.StatusCode),
				),
			}
		}
		if target != nil && len(envelope.Data) > 0 && string(envelope.Data) != "null" {
			return json.Unmarshal(envelope.Data, target)
		}
		return nil
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d: %.500s", response.StatusCode, string(data))
	}
	if target != nil {
		return json.Unmarshal(data, target)
	}
	return nil
}

func checkComfyUI(comfy string) bool {
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(comfy + "/system_stats")
	if err != nil {
		return false
	}
	response.Body.Close()
	return response.StatusCode >= 200 && response.StatusCode < 300
}

func randomID() string {
	data := make([]byte, 16)
	if _, err := rand.Read(data); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(data)
}

func cloneMap(value jsonMap) (jsonMap, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	var cloned jsonMap
	if err := json.Unmarshal(data, &cloned); err != nil {
		return nil, err
	}
	return cloned, nil
}

func mapValue(value any) (jsonMap, bool) {
	if item, ok := value.(jsonMap); ok {
		return item, true
	}
	item, ok := value.(map[string]any)
	return jsonMap(item), ok
}

func sliceValue(value any) []any {
	items, _ := value.([]any)
	return items
}

func stringValue(value any) string {
	if value == nil {
		return ""
	}
	if text, ok := value.(string); ok {
		return strings.TrimSpace(text)
	}
	data, _ := json.Marshal(value)
	return strings.TrimSpace(string(data))
}

func boolValue(value any) bool {
	result, _ := value.(bool)
	return result
}

func numberValue(value any) float64 {
	switch item := value.(type) {
	case float64:
		return item
	case json.Number:
		result, _ := item.Float64()
		return result
	case string:
		result, _ := strconv.ParseFloat(item, 64)
		return result
	default:
		return 0
	}
}

func firstValue(values ...any) any {
	for _, value := range values {
		if value != nil && stringValue(value) != "" {
			return value
		}
	}
	return nil
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}
