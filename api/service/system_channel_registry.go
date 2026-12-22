// 文件职责：按服务端配置登记系统模型渠道与工作流，并以版本化迁移清理已退役的系统条目。

package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/tigerowo/infinite-canvas/config"
	"github.com/tigerowo/infinite-canvas/model"
	"github.com/tigerowo/infinite-canvas/repository"
)

const (
	defaultDeepSeekModel    = "deepseek-flash"
	defaultGrsaiBaseURL     = "https://grsai.dakka.com.cn"
	defaultIndexTTS2Model   = "IndexTTS2"
	systemConfigVersion     = 1
	retiredMiniMaxH3Channel = "default-minimax-h3"
	retiredMiniMaxH3Model   = "MiniMax-H3"
	deployedH3ChannelID     = "deployed-h3-comfy"
)

type systemChannelDefinition struct {
	Build func() (model.ModelChannel, bool, error)
}

func systemChannelDefinitions() []systemChannelDefinition {
	return []systemChannelDefinition{
		{Build: buildDefaultDeepSeekChannel},
		{Build: buildDefaultGrsaiChannel},
		{Build: buildDefaultEdgeTTSChannel},
		{Build: buildDefaultIndexTTS2Channel},
		{Build: buildDefaultH3Channel},
	}
}

// ReconcileSystemChannels creates shared server channels and repairs server-owned fields.
// Existing administrator names, enable switches, weights, timeouts, concurrency and remarks are preserved.
func ReconcileSystemChannels() error {
	// Upgrades may keep administrator-managed channels exactly as configured.
	if config.Cfg.PreserveConfiguredChannels {
		return nil
	}
	if err := runSystemConfigMigrations(); err != nil {
		return err
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return err
	}
	settings = normalizeSettings(settings)
	original, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	registered := false
	for _, definition := range systemChannelDefinitions() {
		desired, available, err := definition.Build()
		if err != nil {
			return err
		}
		if !available {
			continue
		}
		registered = true
		index := channelIndex(settings.Private.Channels, desired.ID)
		if index < 0 {
			settings.Private.Channels = append(settings.Private.Channels, desired)
		} else {
			settings.Private.Channels[index] = mergeSystemChannel(settings.Private.Channels[index], desired)
		}
		publishSystemChannel(&settings, desired)
	}
	if registered {
		enabled := true
		settings.Public.ModelChannel.AllowUserRemoteChannel = &enabled
	}
	settings = normalizeSettings(settings)
	current, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	if bytes.Equal(original, current) {
		return nil
	}
	_, err = repository.SaveSettings(settings, now())
	return err
}

func buildDefaultDeepSeekChannel() (model.ModelChannel, bool, error) {
	key := strings.TrimSpace(config.Cfg.DeepSeekAPIKey)
	if key == "" {
		return model.ModelChannel{}, false, nil
	}
	return model.ModelChannel{
		ID: "default-deepseek-flash", Protocol: "openai", Name: "DeepSeek Flash", BaseURL: "https://api.deepseek.com",
		APIKey: key, Models: []string{defaultDeepSeekModel}, Weight: 1, Timeout: 600, Concurrency: 4, Enabled: true, Remark: "默认文本模型",
	}, true, nil
}

func buildDefaultGrsaiChannel() (model.ModelChannel, bool, error) {
	key := strings.TrimSpace(config.Cfg.GrsaiAPIKey)
	if key == "" {
		return model.ModelChannel{}, false, nil
	}
	return model.ModelChannel{
		ID: "default-grsai-gpt-image", Protocol: ModelChannelProtocolGrsai, Name: "Grsai GPT Image", BaseURL: defaultGrsaiBaseURL,
		APIKey: key, Models: GrsaiModels(), Weight: 1, Timeout: 600, Concurrency: 2, Enabled: true, Remark: "默认图片模型",
	}, true, nil
}

func buildDefaultEdgeTTSChannel() (model.ModelChannel, bool, error) {
	baseURL, key := strings.TrimSpace(config.Cfg.EdgeTTSBaseURL), strings.TrimSpace(config.Cfg.EdgeTTSAPIKey)
	if baseURL == "" || key == "" {
		return model.ModelChannel{}, false, nil
	}
	return model.ModelChannel{
		ID: "default-edge-tts", Protocol: "openai", Name: "Edge-TTS 角色配音", BaseURL: baseURL, APIKey: key,
		Models: []string{"Edge-TTS"}, ModelCapabilities: map[string]string{"Edge-TTS": "audio"},
		Weight: 1, Timeout: 180, Concurrency: 4, Enabled: true, Remark: "羊：云夏；厨师：云健；大爷：云扬备选，无需参考音频",
	}, true, nil
}

func buildDefaultIndexTTS2Channel() (model.ModelChannel, bool, error) {
	baseURL := strings.TrimSpace(config.Cfg.IndexTTS2BaseURL)
	if baseURL == "" {
		return model.ModelChannel{}, false, nil
	}
	return model.ModelChannel{
		ID: "default-indextts2", Protocol: ModelChannelProtocolIndexTTS2, Name: "IndexTTS2", BaseURL: baseURL,
		Models: []string{defaultIndexTTS2Model}, ModelCapabilities: map[string]string{defaultIndexTTS2Model: "audio"},
		Weight: 1, Timeout: 600, Concurrency: 2, Enabled: true, Remark: "默认语音模型",
	}, true, nil
}

func buildDefaultH3Channel() (model.ModelChannel, bool, error) {
	bridgeID := strings.TrimSpace(config.Cfg.H3ComfyBridgeID)
	if bridgeID == "" {
		// An installed system channel remains migratable without a startup env override.
		settings, err := repository.GetSettings()
		if err != nil {
			return model.ModelChannel{}, false, err
		}
		for _, channel := range settings.Private.Channels {
			if channel.ID == deployedH3ChannelID {
				bridgeID = channel.BridgeID
				break
			}
		}
		if bridgeID == "" {
			return model.ModelChannel{}, false, nil
		}
	}
	channel, err := buildH3SystemChannel(bridgeID)
	return channel, err == nil, err
}

func buildH3SystemChannel(bridgeID string) (model.ModelChannel, error) {
	bridge, err := repository.GetComfyBridge(strings.TrimSpace(bridgeID))
	if err != nil {
		return model.ModelChannel{}, errors.New("请选择已注册的系统 Bridge")
	}
	if !bridge.Enabled || bridge.OwnerScope != "system" || bridge.OwnerID != "system" {
		return model.ModelChannel{}, errors.New("H3 部署版需要启用的系统 Bridge")
	}
	entries, err := H3WorkflowEntries()
	if err != nil {
		return model.ModelChannel{}, err
	}
	return model.ModelChannel{
		ID: deployedH3ChannelID, Protocol: "comfyui", Name: "MiniMaxH3服务器部署版", Enabled: true,
		Weight: 1, Timeout: 3600, Concurrency: 1, BridgeID: bridge.ID, ComfyURL: "http://27.159.92.156:7079", Workflows: entries,
	}, nil
}

func mergeSystemChannel(existing, desired model.ModelChannel) model.ModelChannel {
	if existing.ID != deployedH3ChannelID || existing.Name != "H3 服务器部署版" {
		desired.Name = existing.Name
	}
	desired.Enabled = existing.Enabled
	desired.Weight = existing.Weight
	desired.Timeout = existing.Timeout
	if existing.Concurrency > 0 {
		desired.Concurrency = existing.Concurrency
	}
	desired.Remark = existing.Remark
	desired.ModelConcurrency = existing.ModelConcurrency
	desired.ModelAliases = existing.ModelAliases
	desired.SpeechModels = existing.SpeechModels
	if desired.ID == deployedH3ChannelID {
		existing.Workflows = slices.DeleteFunc(existing.Workflows, func(e model.WorkflowEntry) bool { return isLegacyH3WorkflowID(e.WorkflowID) })
		desired.Workflows = mergeSystemWorkflows(existing.Workflows, desired.Workflows)
	}
	return desired
}

func mergeSystemWorkflows(existing, bundled []model.WorkflowEntry) []model.WorkflowEntry {
	// 随包工作流更新定义，但保留管理员对同一工作流的启用状态和标题；未随包的自定义项继续保留。
	result := make([]model.WorkflowEntry, 0, len(existing)+len(bundled))
	for _, desired := range bundled {
		for _, current := range existing {
			if current.Kind == desired.Kind && current.WorkflowID == desired.WorkflowID {
				desired.Enabled = current.Enabled
				if strings.TrimSpace(current.Title) != "" {
					desired.Title = current.Title
				}
				break
			}
		}
		result = append(result, desired)
	}
	for _, current := range existing {
		if !slices.ContainsFunc(bundled, func(entry model.WorkflowEntry) bool {
			return entry.Kind == current.Kind && entry.WorkflowID == current.WorkflowID
		}) {
			result = append(result, current)
		}
	}
	return result
}

func publishSystemChannel(settings *model.Settings, channel model.ModelChannel) {
	public := &settings.Public.ModelChannel
	if channel.ID == deployedH3ChannelID {
		prefix := "workflow:system:" + deployedH3ChannelID + ":workflow:"
		public.AvailableWorkflows = slices.DeleteFunc(public.AvailableWorkflows, func(key string) bool {
			return strings.HasPrefix(key, prefix) && isLegacyH3WorkflowID(strings.TrimPrefix(key, prefix))
		})
		if strings.HasPrefix(public.DefaultVideoWorkflow, prefix) && isLegacyH3WorkflowID(strings.TrimPrefix(public.DefaultVideoWorkflow, prefix)) {
			public.DefaultVideoWorkflow = prefix + optimizedH3WorkflowID
		}
	}
	for _, name := range channel.Models {
		if !slices.Contains(public.AvailableModels, name) {
			public.AvailableModels = append(public.AvailableModels, name)
		}
	}
	for _, entry := range channel.Workflows {
		key := workflowBillingName(WorkflowRef{Scope: "system", ChannelID: channel.ID, Kind: entry.Kind, WorkflowID: entry.WorkflowID})
		if !slices.Contains(public.AvailableWorkflows, key) {
			public.AvailableWorkflows = append(public.AvailableWorkflows, key)
		}
	}
}

func channelIndex(channels []model.ModelChannel, id string) int {
	for index, channel := range channels {
		if channel.ID == id {
			return index
		}
	}
	return -1
}

func runSystemConfigMigrations() error {
	version, err := systemConfigMigrationVersion()
	if err != nil {
		return err
	}
	if version >= systemConfigVersion {
		return nil
	}
	settings, err := repository.GetSettings()
	if err != nil {
		return err
	}
	if version < 1 {
		// 旧版系统自带的 MiniMax-H3 渠道已由部署版 H3 Bridge 取代，只在迁移版本首次升级时移除。
		settings.Private.Channels = slices.DeleteFunc(settings.Private.Channels, func(channel model.ModelChannel) bool {
			return channel.ID == retiredMiniMaxH3Channel
		})
		settings.Public.ModelChannel.AvailableModels = slices.DeleteFunc(settings.Public.ModelChannel.AvailableModels, func(name string) bool {
			return name == retiredMiniMaxH3Model
		})
		if settings.Public.ModelChannel.DefaultVideoModel == retiredMiniMaxH3Model {
			settings.Public.ModelChannel.DefaultVideoModel = ""
		}
		if _, err := repository.SaveSettings(normalizeSettings(settings), now()); err != nil {
			return err
		}
	}
	return repository.SaveSetting(model.SettingKeySystemConfigVersion, json.RawMessage(strconv.Itoa(systemConfigVersion)), now())
}

func systemConfigMigrationVersion() (int, error) {
	item, found, err := repository.GetSetting(model.SettingKeySystemConfigVersion)
	if err != nil || !found {
		return 0, err
	}
	var version int
	if err := json.Unmarshal(item.Value, &version); err != nil {
		return 0, fmt.Errorf("系统配置版本无效: %w", err)
	}
	return version, nil
}
