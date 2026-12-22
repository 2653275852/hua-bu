// 文件职责：校验结构化视频对白，并将角色、参考素材、唱词时间和声音要求确定性编译为 H3 提示词。

package service

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// VideoDialogue is generation input. It is independent of subtitle metadata.
type VideoDialogue struct {
	Version  int                    `json:"version"`
	Mode     string                 `json:"mode"`
	Speakers []VideoDialogueSpeaker `json:"speakers"`
	Lines    []VideoDialogueLine    `json:"lines"`
	Ambience string                 `json:"ambience,omitempty"`
	Music    string                 `json:"music,omitempty"`
}
type VideoDialogueSpeaker struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	ImageNodeID      string `json:"imageNodeId,omitempty"`
	AudioNodeID      string `json:"audioNodeId,omitempty"`
	VoiceDescription string `json:"voiceDescription,omitempty"`
}
type VideoDialogueLine struct {
	ID           string   `json:"id"`
	SpeakerID    string   `json:"speakerId"`
	Text         string   `json:"text"`
	Delivery     string   `json:"delivery"`
	StartSeconds *float64 `json:"startSeconds,omitempty"`
	EndSeconds   *float64 `json:"endSeconds,omitempty"`
}

var dialogueID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
var dialogueControl = regexp.MustCompile(`(?i)</?d\s*>|\(S[0-9]+\)|<(?:Subject|Picture|Audio|Video)\s+[0-9]+>|@\[node:`)

// A paid visual suggestion cannot replace the structured audio performance.
func structuredVisualBody(input WorkflowRunInput, prompt string) string {
	heading := "detailed_description:"
	if input.H3.Mode == "" || input.H3.Mode == "image" {
		heading = "integrated_multimodal_description:"
	}
	start := strings.Index(prompt, heading)
	if start < 0 {
		return ""
	}
	text := prompt[start+len(heading):]
	for _, key := range []string{"\noverall_soundscape:", "\nnon_diegetic_music:"} {
		if end := strings.Index(text, key); end >= 0 {
			text = text[:end]
		}
	}
	return strings.TrimSpace(text)
}

func validateDialoguePlain(label, text string, maximum int) error {
	if utf8.RuneCountInString(text) > maximum {
		return fmt.Errorf("%s过长，最多 %d 字", label, maximum)
	}
	if dialogueControl.MatchString(text) {
		return fmt.Errorf("%s请填写普通文字，不要手动填写说话人编号、对白标签或素材标记", label)
	}
	return nil
}

// Validation never infers a speaker, deletes a line, or changes the user's words.
type VideoDialogueValidationError struct{ Message string }

func (e *VideoDialogueValidationError) Error() string { return e.Message }
func validateVideoDialogue(input WorkflowRunInput) error {
	if err := checkVideoDialogue(input); err != nil {
		return &VideoDialogueValidationError{Message: err.Error()}
	}
	return nil
}
func checkVideoDialogue(input WorkflowRunInput) error {
	d := input.VideoDialogue
	if d == nil {
		return nil
	}
	if input.H3 == nil || input.H3.Mode == "digital_human" || segmentedPromptInput(input) {
		return errors.New("角色对白目前支持 H3 单次生成；不支持旧分段或数字人模式")
	}
	if d.Version != 1 || (d.Mode != "dialogue" && d.Mode != "silent" && d.Mode != "singing") {
		return errors.New("角色对白配置版本或模式无效")
	}
	if len(d.Speakers) > 20 || len(d.Lines) > 80 {
		return errors.New("角色对白最多 20 位角色、80 句台词")
	}
	if err := validateDialoguePlain("环境音", d.Ambience, 3000); err != nil {
		return err
	}
	if err := validateDialoguePlain("配乐", d.Music, 3000); err != nil {
		return err
	}
	if d.Mode == "silent" && len(d.Lines) > 0 {
		return errors.New("无对白模式下仍有台词，请先清空台词或切回角色对白")
	}
	if promptDialogue.MatchString(input.Prompt) || strings.Contains(input.Prompt, "<d>") || strings.Contains(input.Prompt, "</d>") || promptSpeaker.MatchString(input.Prompt) {
		return errors.New("已启用角色对白，画面与动作中不能再填写台词标签或说话人编号；请使用对白列表")
	}
	if d.Mode != "silent" && len(d.Lines) == 0 {
		return errors.New("请添加至少一句台词，或选择无对白模式")
	}
	speakers := map[string]VideoDialogueSpeaker{}
	names := map[string]bool{}
	references := map[string]VideoPromptReference{}
	for _, ref := range input.ReferenceBindings {
		references[ref.Kind+":"+ref.NodeID] = ref
	}
	for i, s := range d.Speakers {
		name := strings.TrimSpace(s.Name)
		if !dialogueID.MatchString(s.ID) || name == "" || speakers[s.ID].ID != "" || names[name] {
			return fmt.Errorf("第 %d 位角色名称为空、重复或身份无效", i+1)
		}
		for label, text := range map[string]string{"角色名称": name, "声音说明": s.VoiceDescription} {
			if err := validateDialoguePlain(label, text, 500); err != nil {
				return err
			}
		}
		for kind, id := range map[string]string{"image": s.ImageNodeID, "audio": s.AudioNodeID} {
			if id != "" {
				ref, ok := references[kind+":"+id]
				limit := len(input.ReferenceImages)
				if kind == "audio" {
					limit = len(input.ReferenceAudios)
				}
				if !ok || ref.Index < 1 || ref.Index > limit {
					return fmt.Errorf("角色“%s”的%s参考未包含在本次素材中，请重新连接或选择", name, map[string]string{"image": "人物图", "audio": "音色"}[kind])
				}
			}
		}
		speakers[s.ID] = s
		names[name] = true
	}
	{
		text, present, _ := extractExplicitDialogue(input.Prompt)
		if (present && text != "") || promptDialogue.MatchString(input.Prompt) {
			return errors.New("已启用角色对白，请把台词放在对白列表；画面与动作中存在另一份对白")
		}
	}
	seen := map[string]bool{}
	previousEnd := -1.0
	for i, line := range d.Lines {
		if !dialogueID.MatchString(line.ID) || seen[line.ID] {
			return fmt.Errorf("第 %d 句台词身份无效或重复", i+1)
		}
		seen[line.ID] = true
		if speakers[line.SpeakerID].ID == "" {
			return fmt.Errorf("第 %d 句台词未选择有效说话人", i+1)
		}
		if d.Mode == "singing" {
			if speakers[line.SpeakerID].AudioNodeID == "" {
				return fmt.Errorf("第 %d 句演唱角色缺少参考音频", i+1)
			}
			if line.StartSeconds == nil || line.EndSeconds == nil {
				return fmt.Errorf("第 %d 句唱词缺少真实开始和结束时间，请先对齐音频", i+1)
			}
			if line.Delivery != "on_screen" && line.Delivery != "off_screen" {
				return fmt.Errorf("第 %d 句演唱请选择画内或画外", i+1)
			}
		}
		if strings.TrimSpace(line.Text) == "" {
			return fmt.Errorf("第 %d 句台词为空", i+1)
		}
		if err := validateDialoguePlain(fmt.Sprintf("第 %d 句台词", i+1), line.Text, 3000); err != nil {
			return err
		}
		if strings.Contains(input.Prompt, strings.TrimSpace(line.Text)) {
			return fmt.Errorf("第 %d 句台词同时出现在画面描述，请只在对白表中保留", i+1)
		}
		switch line.Delivery {
		case "on_screen", "off_screen", "telephone", "voiceover":
		default:
			return fmt.Errorf("第 %d 句发声方式无效", i+1)
		}
		if (line.StartSeconds == nil) != (line.EndSeconds == nil) {
			return fmt.Errorf("第 %d 句需同时填写开始和结束时间", i+1)
		}
		if line.StartSeconds != nil {
			start, end := *line.StartSeconds, *line.EndSeconds
			if math.IsNaN(start) || math.IsNaN(end) || math.IsInf(start, 0) || math.IsInf(end, 0) || start < 0 || end <= start || end > input.H3.Seconds || start < previousEnd {
				return fmt.Errorf("第 %d 句时间须在视频时长内，按列表顺序且不能重叠", i+1)
			}
			previousEnd = end
		}
	}
	return nil
}

// compileVideoDialogue is a deterministic compiler, not an AI rewrite.
func compileVideoDialogue(input WorkflowRunInput) (VideoPromptPreparation, error) {
	if err := validateVideoDialogue(input); err != nil {
		return VideoPromptPreparation{}, err
	}
	d := input.VideoDialogue
	if d == nil {
		return VideoPromptPreparation{}, errors.New("缺少角色对白配置")
	}
	byID := map[string]VideoDialogueSpeaker{}
	refs := map[string]VideoPromptReference{}
	for _, s := range d.Speakers {
		byID[s.ID] = s
	}
	for _, r := range input.ReferenceBindings {
		refs[r.Kind+":"+r.NodeID] = r
	}
	ids := map[string]int{}
	order := []string{}
	// S1、S2 等内部编号按台词首次出现顺序生成，用户调整角色列表顺序不会改变对白绑定。
	for _, line := range d.Lines {
		if ids[line.SpeakerID] == 0 {
			order = append(order, line.SpeakerID)
			ids[line.SpeakerID] = len(order)
		}
	}
	definitions := []string{}
	labels := map[string]string{}
	subjectIndex := 0
	for _, id := range order {
		s := byID[id]
		speaker := "(S" + strconv.Itoa(ids[id]) + ")"
		label := s.Name + " " + speaker
		if s.ImageNodeID != "" {
			subjectIndex++
			label = "<Subject " + strconv.Itoa(subjectIndex) + "> " + s.Name + " " + speaker
			ref := refs["image:"+s.ImageNodeID]
			definitions = append(definitions, fmt.Sprintf("%s is the character in <Picture %d>. Preserve that character's appearance.", label, ref.Index))
		} else {
			definitions = append(definitions, label+" is the vocal source named by the user; no visual reference is assigned.")
		}
		if s.AudioNodeID != "" {
			ref := refs["audio:"+s.AudioNodeID]
			if d.Mode == "singing" {
				definitions = append(definitions, fmt.Sprintf("<Audio %d> is the singing performance reference for %s. Follow its melody, rhythm, phrasing, sustained notes and vocal delivery; sing the exact timed lyrics below. This is a video-generation reference, not an additional background-music or dubbing track.", ref.Index, label))
			} else {
				definitions = append(definitions, fmt.Sprintf("<Audio %d> is only the voice-timbre reference for %s. Speak only the target dialogue below; do not copy the sample's words.", ref.Index, label))
			}
		}
		if strings.TrimSpace(s.VoiceDescription) != "" {
			definitions = append(definitions, label+" voice delivery: "+s.VoiceDescription)
		}
		labels[id] = label
	}
	if len(definitions) == 0 {
		definitions = append(definitions, "Preserve the reference relationships specified in the original visual description below.")
	}
	scene := input.Prompt
	timing := fmt.Sprintf("Requested duration: %g seconds. Aspect ratio: %s.", input.H3.Seconds, input.H3.AspectRatio)
	body := scene + "\n\nAudio performance timeline (the only dialogue source; preserve every line exactly once in this order):\n"
	if d.Mode == "singing" {
		body = scene + "\n\nSinging performance timeline (exact lyrics; times are local to this video and its supplied audio excerpt). Generate the character singing with synchronized lips, breaths and held notes, following the reference melody. Do not turn lyrics into spoken narration.\n"
	}
	transcript := []string{}
	if d.Mode == "silent" {
		body += "No spoken dialogue, narration, singing or other human vocal performance. This does not mute requested ambience or physical sound effects.\n"
	}
	for i, line := range d.Lines {
		timingLine := fmt.Sprintf("Turn %d, after the preceding turn has ended", i+1)
		if i == 0 {
			timingLine = "Turn 1"
		}
		if line.StartSeconds != nil {
			timingLine = fmt.Sprintf("Turn %d, from %g to %g seconds", i+1, *line.StartSeconds, *line.EndSeconds)
		}
		delivery := map[string]string{"on_screen": "speaks on-screen; only this character's lips articulate this line", "off_screen": "speaks from off-screen; no visible character mouths this line", "telephone": "speaks off-screen through the telephone earpiece, with telephone-filtered sound; no visible character mouths this line", "voiceover": "says in an off-screen voiceover; no visible character mouths this line"}[line.Delivery]
		if d.Mode == "singing" {
			delivery = "sings on-screen; this character's lips follow the reference singing for this line"
			if line.Delivery == "off_screen" {
				delivery = "sings off-screen; no visible character mouths this line"
			}
		}
		body += timingLine + ": " + labels[line.SpeakerID] + " " + delivery + ": <d>[Chinese] " + line.Text + "</d>\n"
		body += "All other visible characters keep their lips closed during this line. Other voices remain silent.\n"
		transcript = append(transcript, line.Text)
	}
	var prompt string
	if input.H3.Mode == "" || input.H3.Mode == "image" {
		prompt = "integrated_multimodal_description:\n" + timing + "\n" + strings.Join(definitions, "\n") + "\n\n" + body
	} else {
		prompt = "subject_definitions:\n" + strings.Join(definitions, "\n") + "\n\nsummary:\n[reference generation] " + timing + "\n\nretention_analysis:\nKeep visual references and voice references in their explicitly assigned roles.\n\ndetailed_description:\n" + body
	}
	if strings.TrimSpace(d.Ambience) != "" {
		prompt += "\noverall_soundscape:\n" + d.Ambience + "\n"
	}
	if strings.TrimSpace(d.Music) != "" {
		prompt += "\nnon_diegetic_music:\n" + d.Music + "\n"
	}
	result := VideoPromptPreparation{PreparationMode: "faithful", Prompt: prompt, SpokenText: strings.Join(transcript, "\n"), VisualPrompt: scene}
	if err := validateH3PromptStructure(input, prompt); err != nil {
		return VideoPromptPreparation{}, err
	}
	return result, nil
}
