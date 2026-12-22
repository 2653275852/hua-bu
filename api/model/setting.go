// 文件职责：定义系统公开/私有设置、模型渠道、工作流字段映射、存储、认证和 SoulX 配置结构。
package model

import "encoding/json"

type SettingKey string

const (
	SettingKeyPublic                    SettingKey = "public"
	SettingKeyPrivate                   SettingKey = "private"
	SettingKeyAgentSkillsInitialized    SettingKey = "agent-skills-initialized"
	SettingKeyDefaultAgentSkillsVersion SettingKey = "default-agent-skills-version"
	SettingKeySystemConfigVersion       SettingKey = "system-config-version"

	StorageProviderTypeS3     = "s3"
	StorageProviderTypeWebDAV = "webdav"
)

// ModelChannel 保存服务端模型渠道的私有连接配置，包括凭据、协议映射和可用工作流。
type ModelChannel struct {
	ID       string   `json:"id"`
	Protocol string   `json:"protocol"`
	Name     string   `json:"name"`
	BaseURL  string   `json:"baseUrl"`
	APIKey   string   `json:"apiKey"`
	Models   []string `json:"models"`
	Weight   int      `json:"weight"`
	Timeout  int      `json:"timeout"`
	// ContextWindow is administrator-managed and remains private to the channel configuration.
	ContextWindow    int             `json:"contextWindow,omitempty"`
	ModelConcurrency map[string]int  `json:"modelConcurrency,omitempty"`
	Concurrency      int             `json:"concurrency"`
	Enabled          bool            `json:"enabled"`
	Remark           string          `json:"remark"`
	UploadAPIKey     string          `json:"uploadApiKey,omitempty"`
	BridgeID         string          `json:"bridgeId,omitempty"`
	ComfyURL         string          `json:"comfyUrl,omitempty"`
	WorkflowDir      string          `json:"workflowDir,omitempty"`
	Workflows        []WorkflowEntry `json:"workflows,omitempty"`

	SpeechModels         map[string]SpeechModelConfig `json:"speechModels,omitempty"`
	ModelCapabilities    map[string]string            `json:"modelCapabilities,omitempty"`
	ModelImageInputs     map[string]bool              `json:"modelImageInputs,omitempty"`
	ModelAliases         map[string]string            `json:"modelAliases,omitempty"`
	ParameterTranslation string                       `json:"parameterTranslation,omitempty"`
}

// WorkflowFieldMapping 将工作流节点输入暴露为可编辑字段，并携带默认值、约束和素材绑定规则。
type WorkflowFieldMapping struct {
	ID                 string `json:"id,omitempty"`
	NodeID             string `json:"nodeId"`
	ClassType          string `json:"classType,omitempty"`
	FieldName          string `json:"fieldName"`
	FieldType          string `json:"fieldType,omitempty"`
	Label              string `json:"label,omitempty"`
	Role               string `json:"role,omitempty"`
	SafeToOverride     *bool  `json:"safeToOverride,omitempty"`
	OptionsSource      string `json:"optionsSource,omitempty"`
	Source             string `json:"source,omitempty"`
	SourceIndex        int    `json:"sourceIndex,omitempty"`
	ImageOrder         int    `json:"imageOrder,omitempty"`
	FieldValue         any    `json:"fieldValue,omitempty"`
	Value              any    `json:"value,omitempty"`
	Default            any    `json:"default,omitempty"`
	DefaultValue       any    `json:"defaultValue,omitempty"`
	Enabled            *bool  `json:"enabled,omitempty"`
	Required           bool   `json:"required,omitempty"`
	RandomEnabled      bool   `json:"randomEnabled,omitempty"`
	BindPrompt         bool   `json:"bindPrompt,omitempty"`
	SourceFromUpstream bool   `json:"sourceFromUpstream,omitempty"`
	SourceAutomatic    *bool  `json:"sourceAutomatic,omitempty"`
	Options            []any  `json:"options,omitempty"`
	Min                any    `json:"min,omitempty"`
	Max                any    `json:"max,omitempty"`
	Step               any    `json:"step,omitempty"`
}

// WorkflowEntry 描述可调用工作流及其能力、字段映射和实际执行图。
type WorkflowEntry struct {
	Provider      string                 `json:"provider"`
	Kind          string                 `json:"kind"`
	WorkflowID    string                 `json:"workflowId"`
	Title         string                 `json:"title"`
	Capability    string                 `json:"capability"`
	Enabled       bool                   `json:"enabled"`
	Fields        []WorkflowFieldMapping `json:"fields"`
	WorkflowJSON  map[string]any         `json:"workflowJson,omitempty"`
	WorkflowGraph map[string]any         `json:"workflowGraph,omitempty"`
}

type WorkflowSummary struct {
	Provider   string `json:"provider"`
	Kind       string `json:"kind"`
	WorkflowID string `json:"workflowId"`
	Title      string `json:"title"`
	Capability string `json:"capability"`
	Enabled    bool   `json:"enabled"`
}

// ModelCost 模型算力点配置。
type ModelCost struct {
	Model   string  `json:"model"`
	Credits float64 `json:"credits"`
}

// PublicModelChannelSetting 公开模型渠道配置。
type PublicModelChannelSetting struct {
	AvailableModels        []string                 `json:"availableModels"`
	AvailableWorkflows     []string                 `json:"availableWorkflows"`
	ModelCosts             []ModelCost              `json:"modelCosts"`
	Channels               []PublicModelChannelInfo `json:"channels"`
	DefaultModel           string                   `json:"defaultModel"`
	DefaultImageModel      string                   `json:"defaultImageModel"`
	DefaultVideoModel      string                   `json:"defaultVideoModel"`
	DefaultVideoWorkflow   string                   `json:"defaultVideoWorkflow"`
	DefaultTextModel       string                   `json:"defaultTextModel"`
	DefaultAudioModel      string                   `json:"defaultAudioModel"`
	SystemPrompt           string                   `json:"systemPrompt"`
	SystemPrompts          SystemPromptSetting      `json:"systemPrompts"`
	AllowCustomChannel     *bool                    `json:"allowCustomChannel"`
	AllowUserRemoteChannel *bool                    `json:"allowUserRemoteChannel"`
}

type SystemPromptSetting struct {
	Image         string `json:"image"`
	Video         string `json:"video"`
	Text          string `json:"text"`
	Workflow      string `json:"workflow"`
	WorkflowAgent string `json:"workflowAgent"`
}

// PublicModelChannelInfo 是渠道的公开投影，不包含 API Key、上传密钥或参数转换源码。
type PublicModelChannelInfo struct {
	ParameterTranslationModels []string          `json:"parameterTranslationModels,omitempty"`
	ID                         string            `json:"id"`
	Protocol                   string            `json:"protocol"`
	Name                       string            `json:"name"`
	BaseURL                    string            `json:"baseUrl"`
	Models                     []string          `json:"models"`
	Weight                     int               `json:"weight"`
	Timeout                    int               `json:"timeout"`
	Enabled                    bool              `json:"enabled"`
	Remark                     string            `json:"remark"`
	Workflows                  []WorkflowSummary `json:"workflows,omitempty"`

	SpeechModels      map[string]SpeechModelConfig `json:"speechModels,omitempty"`
	ModelCapabilities map[string]string            `json:"modelCapabilities,omitempty"`
	ModelImageInputs  map[string]bool              `json:"modelImageInputs,omitempty"`
	ModelAliases      map[string]string            `json:"modelAliases,omitempty"`
}

// PublicSetting 仅包含浏览器可见的功能、登录和存储能力配置。
type PublicSetting struct {
	ModelChannel PublicModelChannelSetting `json:"modelChannel"`
	Auth         PublicAuthSetting         `json:"auth"`
	Storage      PublicStorageSetting      `json:"storage"`
}

type PublicStorageSetting struct {
	Mode                    string `json:"mode"`
	AllowUserProvider       bool   `json:"allowUserProvider"`
	AllowUserGlobalProvider bool   `json:"allowUserGlobalProvider"`
}

type PublicStorageConfig struct {
	PublicStorageSetting
	AutoSyncAllAssets bool `json:"autoSyncAllAssets"`
}

type PublicAuthSetting struct {
	AllowRegister *bool                    `json:"allowRegister"`
	LinuxDo       PublicLinuxDoAuthSetting `json:"linuxDo"`
}

type PublicLinuxDoAuthSetting struct {
	Enabled bool `json:"enabled"`
}

// PrivateSetting 保存渠道凭据、认证密钥和存储密钥等服务端私有设置。
type PrivateSetting struct {
	Channels    []ModelChannel        `json:"channels"`
	PromptSync  PromptSyncSetting     `json:"promptSync"`
	AILog       AILogSetting          `json:"aiLog"`
	Auth        PrivateAuthSetting    `json:"auth"`
	Storage     PrivateStorageSetting `json:"storage"`
	SoulXSinger SoulXSingerSetting    `json:"soulxSinger"`
}

type SoulXSingerSetting struct {
	Enabled                *bool  `json:"enabled"`
	BaseURL                string `json:"baseUrl"`
	TimeoutSeconds         int    `json:"timeoutSeconds"`
	Concurrency            int    `json:"concurrency"`
	MixSourceAccompaniment *bool  `json:"mixSourceAccompaniment"`
}

type AILogSetting struct {
	LocalDirectReportEnabled *bool               `json:"localDirectReportEnabled"`
	Cleanup                  AILogCleanupSetting `json:"cleanup"`
}

type AILogCleanupSetting struct {
	Enabled       *bool  `json:"enabled"`
	RetentionDays int    `json:"retentionDays"`
	Cron          string `json:"cron"`
}

type PrivateStorageSetting struct {
	Mode                    string                      `json:"mode"`
	AllowUserProvider       bool                        `json:"allowUserProvider"`
	AllowUserGlobalProvider bool                        `json:"allowUserGlobalProvider"`
	AutoSyncAllAssets       bool                        `json:"autoSyncAllAssets"`
	Providers               []StorageProvider           `json:"providers"`
	RoundRobinCursor        int                         `json:"roundRobinCursor"`
	CapacityCheck           StorageCapacityCheckSetting `json:"capacityCheck"`
	CapacityLimitBytes      int64                       `json:"capacityLimitBytes"`
}

type StorageProvider struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Type            string `json:"type"`
	Endpoint        string `json:"endpoint"`
	Region          string `json:"region"`
	Bucket          string `json:"bucket"`
	AccessKeyID     string `json:"accessKeyId"`
	SecretAccessKey string `json:"secretAccessKey"`
	PublicBaseURL   string `json:"publicBaseUrl"`
	PathPrefix      string `json:"pathPrefix"`
	StorageClass    string `json:"storageClass,omitempty"`
	ACL             string `json:"acl,omitempty"`
	// S3ForceVirtualHostStyle 强制使用 bucket.host 三级域名寻址，KS3 必须开启。
	S3ForceVirtualHostStyle bool   `json:"s3ForceVirtualHostStyle"`
	Username                string `json:"username"`
	Password                string `json:"password"`
	Weight                  int    `json:"weight"`
	Enabled                 bool   `json:"enabled"`
	OwnerUserID             string `json:"ownerUserId"`
	CapacityBytes           int64  `json:"capacityBytes"`
	CapacityCheckedAt       string `json:"capacityCheckedAt"`
	CapacityExceeded        bool   `json:"capacityExceeded"`
}

type StorageCapacityCheckSetting struct {
	Enabled *bool  `json:"enabled"`
	Cron    string `json:"cron"`
}

// PromptSyncSetting 提示词定时同步配置。
type PromptSyncSetting struct {
	Enabled *bool  `json:"enabled"`
	Cron    string `json:"cron"`
}

type PrivateAuthSetting struct {
	LinuxDo PrivateLinuxDoAuthSetting `json:"linuxDo"`
}

type PrivateLinuxDoAuthSetting struct {
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
}

// Setting 将公开或私有设置文档，以及系统初始化标记，按键分别持久化。
type Setting struct {
	Key       SettingKey      `json:"key" gorm:"primaryKey"`
	Value     json.RawMessage `json:"value" gorm:"serializer:json;type:longtext"`
	CreatedAt string          `json:"createdAt"`
	UpdatedAt string          `json:"updatedAt"`
}

// Settings 是服务层读写时组合使用的公开/私有配置快照，并非单条数据库记录。
type Settings struct {
	Public  PublicSetting  `json:"public"`
	Private PrivateSetting `json:"private"`
}
