// 文件职责：查询用户生成历史详情，按白名单返回安全参数、提示词版本和公开错误信息。
package service
import("encoding/json";"strings";"github.com/tigerowo/infinite-canvas/model";"github.com/tigerowo/infinite-canvas/repository")
func historyItem(row repository.GenerationHistoryRow)map[string]any{return map[string]any{"id":row.ID,"kind":row.Kind,"model":row.Model,"status":row.Status,"progress":row.Progress,"sourceId":row.SourceID,"nodeId":row.NodeID,"url":row.URL,"error":PublicGenerationError(row.Error),"createdAt":row.CreatedAt}}
func UserGenerationHistory(userID string,q model.Query,status,sourceID string)(any,error){rows,total,err:=repository.ListGenerationHistory(userID,q,status,sourceID);if err!=nil{return nil,err};items:=make([]map[string]any,0,len(rows));for _,row:=range rows{items=append(items,historyItem(row))};return map[string]any{"items":items,"total":total},nil}
// 详情从请求快照恢复用户可见参数；提示词准备日志需从 messages 中拆出用户 JSON，且不返回最终执行正文。
func UserGenerationHistoryDetail(userID,kind,id string)(map[string]any,error){
 row,err:=repository.GetGenerationHistory(userID,kind,id);if err!=nil{return nil,err};item:=historyItem(row)
 var input map[string]any;_=json.Unmarshal([]byte(row.RequestBody),&input)
 if kind=="preparation"{if messages,ok:=input["messages"].([]any);ok{for _,m:=range messages{v,_:=m.(map[string]any);if v["role"]=="user"{if text,ok:=v["content"].(string);ok{var data map[string]any;if json.Unmarshal([]byte(text),&data)==nil{if _,original:=data["prompt"];original{input=data;break}}}}}}}
 parameters:=historySafeParameters(input);original,final:=row.Prompt,""
 if prompt,ok:=input["prompt"].(string);ok{final=prompt;if original==""{original=prompt}}
 if text,ok:=input["input"].(string);ok&&original==""{original=text;final=text}
 if prepared,ok:=input["videoPrompt"].(map[string]any);ok{
  if text,ok:=prepared["originalPrompt"].(string);ok{original=text};if text,ok:=prepared["prompt"].(string);ok{final=text}
  if segments,ok:=prepared["segments"].([]any);ok&&len(segments)>0{var prompts []string;for _,raw:=range segments{seg,_:=raw.(map[string]any);if text,ok:=seg["prompt"].(string);ok{prompts=append(prompts,text)}};final=strings.Join(prompts,"\n\n---\n\n")}
  parameters["preparedReferences"]=historySafeValue(prepared["references"])
 }
 if node,ok:=input["nodeId"].(string);ok{item["nodeId"]=node}
 if kind=="preparation"{final=""}
 item["originalPrompt"],item["finalPrompt"],item["parameters"]=original,final,parameters
 return item,nil
}
// 详情仅返回显式允许的参数白名单，避免渠道密钥、系统提示词和原始响应随历史接口泄漏。
func historySafeParameters(input map[string]any)map[string]any{
 result:=map[string]any{}
 for _,key:=range []string{"size","quality","resolution","aspectRatio","seconds","duration","videoSeconds","videoQuality","videoGenerateAudio","videoWatermark","generate_audio","count","n","seed","negative_prompt","negativePrompt","voice","audioVoice","audioFormat","audioSpeed","audioInstructions","instructions","response_format","speed","spokenText","h3","ref","referenceBindings","referenceImages","referenceVideos","referenceAudios","sourceVideo","clips","audio","burnSubtitles","subtitleSize","image_urls","image_url","image","first_frame_image","last_frame_image"}{if value,ok:=input[key];ok{result[key]=historySafeValue(value)}}
 return result
}
// 递归剔除凭据/签名字段，并隐藏内嵌媒体 data URL；历史页不承担传输原始文件的职责。
func historySafeValue(value any)any{
 switch v:=value.(type){
 case map[string]any:out:=map[string]any{};for k,x:=range v{low:=strings.ToLower(k);if strings.Contains(low,"key")&&low!="keyframerole"||strings.Contains(low,"token")||strings.Contains(low,"secret")||strings.Contains(low,"authorization")||strings.Contains(low,"password")||low=="signature"{continue};out[k]=historySafeValue(x)};return out
 case []any:out:=make([]any,0,len(v));for _,x:=range v{out=append(out,historySafeValue(x))};return out
 case string:if strings.HasPrefix(v,"data:"){return "内嵌媒体未展示"};return v
 default:return value
 }
}
