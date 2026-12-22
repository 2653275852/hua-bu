package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

var bridgeConfigMu sync.Mutex

var bridgeEnvKeys = []string{
	"COMFY_BRIDGE_SERVER", "COMFY_BRIDGE_TOKEN", "COMFYUI_URL", "COMFYUI_PEERS",
	"COMFYUI_WORKERS", "COMFY_WORKFLOW_DIR", "COMFY_OUTPUT_ADDRESS", "COMFY_OUTPUT_BASE_URL",
}

func bridgeRootForExecutable(executable, cwd string) string {
	directory := filepath.Dir(executable)
	if strings.EqualFold(filepath.Base(directory), "dist") {
		return filepath.Dir(directory)
	}
	for _, name := range []string{".env", "go.mod"} {
		if _, err := os.Stat(filepath.Join(directory, name)); err == nil {
			return directory
		}
	}
	return cwd
}

func bridgeProjectDir() (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return bridgeRootForExecutable(executable, cwd), nil
}

func bridgeOptionsPath() (string, error) {
	root, err := bridgeProjectDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(root, ".env"), nil
}

func decodeBridgeEnv(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	if raw[0] == '"' || raw[0] == '\'' {
		quote := raw[0]
		for index := 1; index < len(raw); index++ {
			if quote == '"' && raw[index] == '\\' {
				index++
				continue
			}
			if raw[index] == quote {
				tail := strings.TrimSpace(raw[index+1:])
				if tail != "" && !strings.HasPrefix(tail, "#") {
					return "", errors.New("引号后只能是注释")
				}
				if quote == '\'' {
					return raw[1:index], nil
				}
				return strconv.Unquote(raw[:index+1])
			}
		}
		return "", errors.New("引号未闭合")
	}
	value, _, _ := strings.Cut(raw, "#")
	return strings.TrimSpace(value), nil
}

func bridgeEnvLine(line string) (string, string, bool) {
	line = strings.TrimSpace(strings.TrimPrefix(line, "\uFEFF"))
	line = strings.TrimPrefix(line, "export ")
	key, value, ok := strings.Cut(line, "=")
	key = strings.TrimSpace(key)
	if !ok || strings.HasPrefix(key, "#") || key == "" {
		return "", "", false
	}
	return key, value, true
}

func loadBridgeOptions() (*bridgeOptions, error) {
	path, err := bridgeOptionsPath()
	if err != nil {
		return nil, err
	}
	return loadBridgeOptionsAt(path)
}

func loadBridgeOptionsAt(path string) (*bridgeOptions, error) {
	bridgeConfigMu.Lock()
	defer bridgeConfigMu.Unlock()
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("读取项目 .env 失败：%w", err)
	}
	defer file.Close()
	values := map[string]string{}
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 1024*1024)
	for line := 1; scanner.Scan(); line++ {
		key, raw, ok := bridgeEnvLine(scanner.Text())
		if !ok {
			continue
		}
		value, err := decodeBridgeEnv(raw)
		if err != nil {
			return nil, fmt.Errorf(".env 第 %d 行的 %s 格式无效", line, key)
		}
		values[key] = value
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("读取项目 .env 失败：%w", err)
	}
	options := &bridgeOptions{
		Server: values["COMFY_BRIDGE_SERVER"], Token: values["COMFY_BRIDGE_TOKEN"],
		Comfy: values["COMFYUI_URL"], WorkflowDir: values["COMFY_WORKFLOW_DIR"],
		OutputAddress: values["COMFY_OUTPUT_ADDRESS"], OutputBaseURL: values["COMFY_OUTPUT_BASE_URL"],
	}
	if peers := values["COMFYUI_PEERS"]; peers != "" {
		if strings.HasPrefix(peers, "[") || peers == "null" {
			if err := json.Unmarshal([]byte(peers), &options.ComfyPeers); err != nil {
				return nil, errors.New(".env 的 COMFYUI_PEERS 必须为 JSON 数组或逗号分隔的地址")
			}
		} else {
			options.ComfyPeers = strings.Split(peers, ",")
		}
	}
	if workers := values["COMFYUI_WORKERS"]; workers != "" {
		if err := json.Unmarshal([]byte(workers), &options.Workers); err != nil {
			return nil, errors.New(".env 的 COMFYUI_WORKERS 必须为 JSON 数组")
		}
	}
	return options, nil
}

func saveBridgeOptions(options bridgeOptions) error {
	path, err := bridgeOptionsPath()
	if err != nil {
		return err
	}
	return saveBridgeOptionsAt(path, options)
}

func saveBridgeOptionsAt(path string, options bridgeOptions) error {
	bridgeConfigMu.Lock()
	defer bridgeConfigMu.Unlock()
	peers, err := json.Marshal(options.ComfyPeers)
	if err != nil {
		return err
	}
	workers, err := json.Marshal(options.Workers)
	if err != nil {
		return err
	}
	values := map[string]string{
		"COMFY_BRIDGE_SERVER": options.Server, "COMFY_BRIDGE_TOKEN": options.Token,
		"COMFYUI_URL": options.Comfy, "COMFYUI_PEERS": string(peers), "COMFYUI_WORKERS": string(workers),
		"COMFY_WORKFLOW_DIR": options.WorkflowDir, "COMFY_OUTPUT_ADDRESS": options.OutputAddress,
		"COMFY_OUTPUT_BASE_URL": options.OutputBaseURL,
	}
	data, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	written := map[string]bool{}
	lines := []string{}
	if len(data) > 0 {
		for _, line := range strings.Split(strings.TrimRight(string(data), "\r\n"), "\n") {
			key, _, ok := bridgeEnvLine(line)
			if value, known := values[key]; ok && known {
				if !written[key] {
					lines = append(lines, key+"="+strconv.Quote(value))
					written[key] = true
				}
			} else {
				lines = append(lines, strings.TrimSuffix(line, "\r"))
			}
		}
	}
	for _, key := range bridgeEnvKeys {
		if !written[key] {
			lines = append(lines, key+"="+strconv.Quote(values[key]))
		}
	}
	temporary, err := os.CreateTemp(filepath.Dir(path), ".env-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temporary.Name())
	defer temporary.Close()
	if err := temporary.Chmod(0600); err != nil {
		return err
	}
	if _, err := temporary.WriteString(strings.Join(lines, "\n") + "\n"); err != nil {
		return err
	}
	if err := temporary.Sync(); err != nil {
		return err
	}
	if err := temporary.Close(); err != nil {
		return err
	}
	return os.Rename(temporary.Name(), path)
}

// This explicit one-time import never runs during ordinary service startup.
func importBridgeOptions(source, workflowDirectory string) error {
	path, err := bridgeOptionsPath()
	if err != nil {
		return err
	}
	if _, err := os.Stat(path); err == nil {
		return errors.New("项目 .env 已存在，拒绝覆盖")
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	data, err := os.ReadFile(source)
	if err != nil {
		return err
	}
	var options bridgeOptions
	if err := json.Unmarshal(data, &options); err != nil {
		return errors.New("导入配置格式无效")
	}
	if workflowDirectory != "" {
		options.WorkflowDir = workflowDirectory
	}
	return saveBridgeOptionsAt(path, options)
}
