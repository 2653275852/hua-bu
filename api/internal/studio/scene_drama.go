package studio

import "encoding/json"

type DramaBrief struct {
	EpisodeRange string `json:"episodeRange,omitempty"`
	Characters   string `json:"characters,omitempty"`
	Genre        string `json:"genre,omitempty"`
	AspectRatio  string `json:"aspectRatio,omitempty"`
}

func dramaBrief(raw json.RawMessage) (string, error) {
	var value DramaBrief
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", err
	}
	data, err := json.Marshal(value)
	return string(data), err
}

type scenePolicy struct {
	Stages []string
	Goal   string
	Kinds  map[string]string
}

func dramaPolicy() scenePolicy {
	return scenePolicy{
		Stages: []string{"brief", "outline", "script", "assets", "storyboard", "media", "composition", "review"},
		Goal:   "短剧按剧集、场次、角色关系及剧情连续性制作。保留导入剧本事实，先建立人物场景参考，再拆分镜头。维护跨集角色、服装、场景、对白和剧情连续性。",
		Kinds:  map[string]string{"brief": "drama_brief", "outline": "story_outline", "script": "episode_script", "assets": "character_scene_bible", "storyboard": "episode_storyboard", "media": "episode_media_plan", "composition": "episode_edit_plan", "review": "continuity_report"},
	}
}
