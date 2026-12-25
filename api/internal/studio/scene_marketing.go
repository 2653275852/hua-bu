package studio

import "encoding/json"

type MarketingBrief struct {
	Product  string `json:"product,omitempty"`
	Facts    string `json:"facts,omitempty"`
	Audience string `json:"audience,omitempty"`
	Channel  string `json:"channel,omitempty"`
	Duration string `json:"duration,omitempty"`
	CTA      string `json:"cta,omitempty"`
}

func marketingBrief(raw json.RawMessage) (string, error) {
	var value MarketingBrief
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", err
	}
	data, err := json.Marshal(value)
	return string(data), err
}

func marketingPolicy() scenePolicy {
	return scenePolicy{
		Stages: []string{"brief", "concept", "script", "storyboard", "assets", "media", "composition", "review"},
		Goal:   "营销广告按商品、受众、营销目标、真实卖点依据、Hook、渠道和CTA制作。先确认创意和商品呈现镜头，再准备品牌素材。严禁编造产品参数、功效和优惠；按创意方案和投放变体管理版本，不使用分集短剧逻辑。",
		Kinds:  map[string]string{"brief": "marketing_brief", "concept": "advertising_concept", "script": "ad_script", "storyboard": "ad_storyboard", "assets": "brand_product_references", "media": "ad_media_plan", "composition": "ad_variant_edit_plan", "review": "claims_delivery_report"},
	}
}
