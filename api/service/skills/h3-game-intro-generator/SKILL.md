---
name: H3 合作游戏开场动画生成器
description: 面向想制作双人合作游戏主菜单或开场动画的用户。用户需提供两位玩家名称、游戏名称、目标视觉风格，并可上传角色参考图。Skill 会先锁定人物身份特征，基于固定菜单布局生成与色彩、按钮、图标和字体联动的确认首图；用户确认后，回填角色、界面文案和事件节奏，生成完整视频提示词并制作最终开场视频。最终输出一条包含双人角色、玩家信息卡和主菜单交互动效的游戏开场视频。适用于合作游戏概念展示、角色化菜单和社交内容，不适用于完整可玩游戏开发、复杂多页面 UI、精确品牌标识复刻或无角色的通用片头
---

# Co-op Game Intro Generator

Use this Skill for a co-op game intro with a menu, two players and an animated transition into the game world. Reuse known style, player names, game title and available references. One confirmation image is useful when direction is unresolved; reuse an existing suitable image. If the user already authorized continuous production, proceed within that scope without repeated approval gates. For a concept-only request, stop at the requested deliverable. Read current generation capabilities; do not invent or switch to unavailable models.

## Required References

These two templates are mandatory runtime inputs, not optional background notes:

- Use `references/h3-confirmation-image-template.md` when building the confirmation-image prompt in STEP 3 and generating the first confirmation image in STEP 4. Fill the template fields in order and do not skip framework, palette, UI, character, typography, layout, or negative-constraint fields.
- Before STEP 6, read current generation configuration. Use `references/h3-video-prompt-template.md` for visual/event planning, adapting duration and fields to the actual selected backend. Read only this template when entering video production; do not load the full package's attachments in advance.

If either template is unavailable, stop and report that the Skill package is incomplete instead of improvising a different prompt structure.

## STEP 1: Ask for visual style
Reuse the requested style; ask only if the choice materially changes the result and no reasonable default exists. Style controls palette, texture, characters, outfits, UI, icons and typography.

## STEP 2: Collect player and game info
Collect PLAYER 1 name, PLAYER 2 name, and game title. If the user provides character images, use PLAYER 1 and PLAYER 2 refs only for identity mapping: recognizable face silhouette, hairstyle, glasses, relative facial proportions, and distinctive traits. Do not inherit photographic realism, skin texture, real-world lighting, camera quality, or the original image style; redesign the face into the selected visual style while preserving identity anchors.

## STEP 3: Build the GPT confirmation-image prompt
Load and follow `references/h3-confirmation-image-template.md` as the required prompt skeleton. Use a fixed framework + dynamic style fill + palette-linked prompt structure:

1. **Overall Style**: always preserve game main menu UI, high-quality game promo poster, deep UI-character integration, modern commercial game UI design, strong visual impact, clean composition, and avoid over-decoration. Add other style terms from the selected style.
2. **Color Palette**: always follow: xx as main color, xx as UI body color, xx as text color, xx as functional accent color, red as danger accent, palette within five colors, high-contrast color blocking, fresh modern look, and xx-style color language. All later UI/button/icon/type colors must match this palette.
3. **Composition**: preserve 16:9 landscape, full-frame background, x centered characters, UI around rather than blocking them, upper-left player card, right-side vertical menu, bottom caution tape, a few corner graffiti accents, Z reading path, enough negative space, clear hierarchy, and Continue as the visual focus.
4. **Background**: follow pure xx background, slight xx texture, large solid-color blank space, texture only as detail, avoid heavy dirt/dense scratches/too much ink splash/large paint splatter, a little black spray-paint edge detail, clean modern premium UI-first background. Derive xx and additions from the selected style.
5. **Character Style**: strictly expand according to the selected style. Use source text only as dimension guidance, not fixed style.
6. **Character A**: facial features from character image 1; expression, rendering, and outfit follow selected style; optional compatible outfit dimensions include khaki short jacket, black inner layer, black cargo pants, brown boots, adventurer outfit. Fixed action: cross-legged, hands on floor, slight backward lean, looking up.
7. **Character B**: facial features from character image 2; expression, rendering, and outfit follow selected style; optional compatible outfit dimensions include green thick jacket, burgundy padded lining, white inner shirt, black pants, thick boots. Fixed action: cross-legged, hands in front of legs, slight forward lean, looking at camera.
8. **Lighting**: preserve top main light, upper-left warm/cool fill, soft bottom ambient reflection, soft shadows, contact shadows, rim light, high-quality GI, and natural character-background integration. Choose warm/cool from style.
9. **Game UI**: preserve console game menu, unified button size, rounded rectangles, slight tilt, minimal spray/drip elements, modern clean sticker design, readability, and no over-decoration. Button body, outline, and glow colors must match the palette.
10. **Layout Rules**: preserve horizontal long buttons, unified width/height/radius, width adapted to text, single-line titles only, no wrapping, no two-line titles, centered text, consistent margins and spacing.
11. **Buttons**: adapt colors from palette and icons from selected style. Continue is the large visual-center highlighted button with hover/click state. Start New Game is above Continue. Settings remains visually consistent. Exit Game uses danger/exit cue with red accents allowed.
12. **Player Cards**: preserve upper-left x-player info cards, irregular rectangular card, outline, slight edge damage, left logo/icon, right three-level info (PLAYER label, nickname, READY), bold sans-serif, industrial sticker design. Card colors, outline, READY color, and logo style follow palette and selected style.
13. **Icon System**: derive icon style from selected style, colors from palette, and keep one-row-only, no wrapping, no stacking, at most one row per UI block, minimal quantity, unified size, never stealing focus.
14. **Typography**: preserve bold sans-serif, all caps, Anton/Impact/Burbank/Tungsten-like weight, tight tracking, heavy strokes, clear hierarchy, single-line typography, no wrapping, button width adapts to text, never two-line menu titles. Colors and texture follow palette and selected style.

## STEP 4: Generate the first confirmation image
Generate only one confirmation image from the filled `references/h3-confirmation-image-template.md`. Preserve the framework structure, while making the selected style visibly dominant.

## STEP 5: Wait for approval
If the user requested image review before video, wait for that review. Existing approval or explicit continuous-production authorization is sufficient; do not ask again for the same direction. Changes to names, identity or style require checking affected inputs, not automatically regenerating every asset.

## STEP 6: Refill the video prompt and generate with the current global model
Use the current available backend and load `references/h3-video-prompt-template.md` when needed. Replace placeholders with confirmed style, real node references, names, UI copy and timing. Missing optional identity/height references are omitted, never invented. The template's 15 seconds is an example, not a model limit or an instruction to override user duration. H3 uses reference mode and h3.megapixels with the current duration limits; no old segments, resolution or strict first/last-frame parameters.

H3 prompt contains visuals, actions, camera and visible UI text only. Spoken lines belong exclusively in videoDialogue.lines, with stable speakers and real reference IDs; no manual (S1) or <d> tags. UI sound effects belong in ambience, requested music in music. No dialogue uses mode=silent with empty lines, which does not disable the native audio track; generateAudio=false is unsupported. For fully silent delivery set composition clip.volume=0.

Generate image/video with real sourceNodeIds, inheriting the user/current aspect ratio; 16:9 is the menu template default only when no format is selected. Multiple successful clips can be arranged with create_composition_node / arrange_composition_clips and actually rendered with submit_composition / get_composition_progress. Grouping is only asset organization. Never claim exact UI spelling or a completed render without checking the real result.

## STEP 7: Repair common failures
If text is unreadable, reduce on-screen text. If identities swap, strengthen names, positions, and colors. If faces drift, reuse uploaded refs and explicitly preserve identity anchors, hairstyle, and outfit anchors while keeping the face rendered in the selected visual style. If the selected style is weak, rewrite Overall Style, Color Palette, Character Style, Background, Game UI, Buttons, Icons, and Typography instead of changing layout framework.
