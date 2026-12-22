// 文件职责：验证可选 AI 整理结果，并在不调用模型的情况下适配原始 H3 提示词结构。

package service

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Optional AI drafts are reviewable suggestions. Enforce executable structure
// and immutable segments, but report uncertain dialogue comparisons as warnings.
func validateOptimizedVideoPrompt(input WorkflowRunInput, result *VideoPromptPreparation) error {
	if input.H3 == nil || result == nil {
		return errors.New("缺少 H3 参数或整理结果")
	}
	text := result.Prompt
	if segmentedPromptInput(input) {
		if len(result.Segments) != len(input.H3.Segments) {
			return errors.New("整理不能增加、删除或合并工作流分段")
		}
		text = ""
		for i, segment := range result.Segments {
			original := input.H3.Segments[i]
			if segment.Seconds != original.Seconds {
				return errors.New("整理改变了分段时长")
			}
			if err := validateH3PromptStructure(input, segment.Prompt); err != nil {
				return err
			}
			text += segment.Prompt + "\n"
		}
	} else {
		if len(result.Segments) != 0 {
			return errors.New("单镜头工作流不能增加分段")
		}
		if err := validateH3PromptStructure(input, text); err != nil {
			return err
		}
	}

	if input.VisualOnlyOptimization {
		visual := structuredVisualBody(input, text)
		if promptDialogue.MatchString(text) || strings.TrimSpace(dialogueText(text)) != "" {
			return errors.New("画面优化不得新增对白，请重试")
		}
		if strings.TrimSpace(visual) == "" {
			return errors.New("画面优化未返回画面描述")
		}
		guardInput := input
		guardInput.Prompt, guardInput.VideoDialogue = visual, input.DialogueOptimizationGuard
		if err := validateVideoDialogue(guardInput); err != nil {
			return err
		}
		result.SpokenText = ""
		return nil
	}
	actual, expected := dialogueText(text), expectedDialogue(input)
	_, _, complete := extractExplicitDialogue(dialogueSource(input))
	if (complete || expected != "") && speechComparable(actual) != speechComparable(expected) {
		result.Warnings = append(result.Warnings, "AI 优化后的台词与原文可能不一致，请核对后再采用；原始输入未修改。")
	}
	result.SpokenText = actual
	return nil
}

// This path is deliberately deterministic: no text model, no credit operation,
// no inferred faces/voices, and no prose is promoted into dialogue tags.
func faithfullyAdaptH3Prompt(input WorkflowRunInput) VideoPromptPreparation {
	result := VideoPromptPreparation{PreparationMode: "faithful"}
	adapt := func(text string, seconds float64) string {
		if hasH3PromptSections(input, text) {
			return text
		}
		timing := fmt.Sprintf("Requested duration: %g seconds. Aspect ratio: %s. Follow the user's shot order, camera decisions and audio constraints exactly.", seconds, input.H3.AspectRatio)
		if input.H3.Mode == "" || input.H3.Mode == "image" {
			return "integrated_multimodal_description:\n" + timing + "\n\n" + text + ""
		}
		definitions := []string{}
		seen := map[string]bool{}
		for _, tag := range h3SegmentMediaTag.FindAllString(text, -1) {
			if !seen[tag] {
				definitions = append(definitions, tag+" is the supplied reference at this index. Its role and retained features are specified in the original description below.")
				seen[tag] = true
			}
		}
		// Preserve explicit subject declarations if the source already uses them.
		for _, tag := range promptSubject.FindAllString(text, -1) {
			if !seen[tag] {
				definitions = append(definitions, tag+" retains the definition given in the original description below.")
				seen[tag] = true
			}
		}
		if len(definitions) == 0 {
			definitions = append(definitions, "Use only the supplied original description; no reference role is inferred.")
		}
		return "subject_definitions:\n" + strings.Join(definitions, "\n") + "\n\nsummary:\n[reference generation] " + timing + "\n\nretention_analysis:\nPreserve only the reference relationships explicitly specified by the user below.\n\ndetailed_description:\n" + text + ""
	}
	if segmentedPromptInput(input) {
		result.Segments = append([]H3SegmentInput(nil), input.H3.Segments...)
		for i := range result.Segments {
			result.Segments[i].Prompt = adapt(result.Segments[i].Prompt, result.Segments[i].Seconds)
		}
	} else {
		result.Prompt = adapt(input.Prompt, input.H3.Seconds)
	}
	result.SpokenText = expectedDialogue(input)
	return result
}

func hasH3PromptSections(input WorkflowRunInput, text string) bool {
	cursor := 0
	for _, field := range h3PromptFields(input) {
		positions := regexp.MustCompile("(?m)^"+regexp.QuoteMeta(field)).FindAllStringIndex(text, -1)
		if len(positions) != 1 || positions[0][0] < cursor {
			return false
		}
		cursor = positions[0][1]
	}
	return true
}

var negatedDialogueHeading = regexp.MustCompile("(?:无|没有|不要|无需|不含|禁止|不需要|不生成)$")
var explicitNoSpeech = regexp.MustCompile("无对白|无台词|无旁白|没有任何人说话|不要生成人声")

// A negative sound instruction is not a dialogue heading. Preserve explicit
// silence so an old spokenText field cannot restore speech to a silent shot.
func explicitDialogueHeadings(source string) (positive [][]int, silence bool) {
	for _, location := range promptDialogueHeading.FindAllStringIndex(source, -1) {
		prefix := []rune(source[:location[0]])
		if len(prefix) > 12 {
			prefix = prefix[len(prefix)-12:]
		}
		if negatedDialogueHeading.MatchString(strings.TrimSpace(string(prefix))) {
			silence = true
			continue
		}
		positive = append(positive, location)
	}
	return positive, silence || explicitNoSpeech.MatchString(source)
}
