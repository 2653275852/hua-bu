/**
 * 文件职责：实现前端服务与 API 客户端中的生成、历史职责。
 */

export type GenerationRecord = { id:string; kind:string; model:string; status:string; progress:number; sourceId:string; nodeId:string; url:string; error:string; createdAt:string; originalPrompt?:string; finalPrompt?:string; parameters?:Record<string,unknown> };
async function request<T>(token:string,path:string,signal?:AbortSignal):Promise<T>{
 const response=await fetch("/huabu/api/v1/generation-history"+path,{headers:{Authorization:"Bearer "+token},signal});
 const result=await response.json();if(!response.ok||result.code!==0)throw new Error(result.msg||"读取生成记录失败");return result.data;
}
export const listGenerationHistory=(token:string,params:URLSearchParams,signal?:AbortSignal)=>request<{items:GenerationRecord[];total:number}>(token,"?"+params,signal);
export const getGenerationHistory=(token:string,kind:string,id:string,signal?:AbortSignal)=>request<GenerationRecord>(token,"/"+encodeURIComponent(kind)+"/"+encodeURIComponent(id),signal);
