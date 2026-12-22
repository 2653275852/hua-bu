/** 定义部署版 H3 优化工作流的参数映射、参考素材、对白结构和音轨处理约束。 */

import { H3_DURATION_DESCRIPTION } from "@/lib/h3-workflow";

export const H3_WORKFLOWS_SKILL = `【H3 优化版工具协议】
先读取 get_generation_config，只选择 h3Workflows 已开放的入口。部署版统一使用 videoBackend=h3-1，对应 minimax_h3_optimized_api.json；current 沿用当前配置，api 使用 API 视频模型。
这是 YZ 多参考生视频优化版，两阶段 beta 12 步（8+4），潜空间 1.5 倍放大，自带音轨。
h3.mode=reference；画质只填写h3.megapixels=0.2/0.5/0.8/1，默认最低档0.2。用户和Agent修改同一个MP字段，更新已有节点未指定画质时保留节点MP；不再传resolution。544P/832P/1024P/1152P分别为0.2/0.5/0.8/1MP展示，由程序推导。最终宽高以媒体元数据为准。
h3.seconds或seconds设置目标总时长。${H3_DURATION_DESCRIPTION}以get_generation_config的videoDuration及对应h3Workflows.duration为准；参考视频每条15秒限制不是输出时长限制。可用档位内的25秒或40秒不因超过15秒而强制拆段；不得为了满足时长擅自降低用户选择的MP。帧数24fps按17n+5向上对齐，实际时长可能略长；不能保证所有素材永不OOM。
最多9图、3参考视频（每条2～15秒）、3音频，按sourceNodeIds中各类型顺序编号；Agent提示词用图片1/视频1/音频1说明职责，内部Picture/Subject/Audio标签由后端整理，不手拼到角色/台词字段。不得凭空引用。视频参考会附带原声；只需末态时可capture_video_frame取尾帧作普通图片参考，避免无必要地上传原视频；输入格式仍按实际校验。
多镜头写在一条prompt中，设置总时长。无旧Easy分段上下文、逐段seed、独立源视频精修、数字人驱动锁定、首尾帧锁定；禁止传segments、sourceVideoNodeId、keyframeRole、continuityMode或refine参数。需要多个独立片段时创建多个视频节点。
修改或重试已有视频时在generate_video传nodeId直接更新原节点；角色和对白保存在此节点内部，不创建额外节点。新视频节点必须提供videoDialogue={version:1,mode:"dialogue"或"silent",speakers:[],lines:[]}。有对白时speakers填写稳定id、name、可选imageNodeId/audioNodeId；lines按顺序填写id、speakerId、text、delivery（on_screen/off_screen/telephone/voiceover）。参考节点同时放sourceNodeIds。prompt只写画面动作机位，不重复台词、不手写S编号或d标签；后端确定编译。可选ambience/music为空不追加声音要求。

演唱使用videoDialogue.mode=singing，角色关联对应歌曲裁片，lines包含唱词及真实局部startSeconds/endSeconds；按需使用align_audio_lyrics/get_audio_lyrics取得时间，不分析调号。普通唱歌片段默认自动把绑定音频加入composition.audio并静音video。MV可includeSingingAudio=false、只添加与驱动裁片不同ID的完整混合歌曲、所有video clip.volume=0；false会移除speaker同ID音轨，保留不同ID的主歌曲和clip音量，配置后get_node核对。用户明确选择视频原声时再保留相应clip音量。
generateAudio=false尚不支持；不能承诺静音。遵循autoGenerateMedia，未提交时明确只创建配置；提交后只按真实任务状态报告。`;
