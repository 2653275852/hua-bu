// 文件职责：从供应商响应提取安全错误信号，并按嵌入规则映射为不泄露内部细节的公开文案。
package service

import (
    _ "embed"
    "encoding/json"
    "regexp"
    "strings"
)

// 错误规则与浏览器共享固定文案；对外不回显供应商原文、用户提示词或堆栈。
//go:embed generation-error-rules.json
var generationErrorRulesJSON []byte

type GenerationErrorPresentation struct {
    Code string `json:"code"`
    Message string `json:"message"`
}

type generationErrorRule struct {
    GenerationErrorPresentation
    Patterns []string `json:"patterns"`
    compiled []*regexp.Regexp
}

var generationErrorCatalog = func() struct {
    Fallback GenerationErrorPresentation `json:"fallback"`
    Rules []generationErrorRule `json:"rules"`
} {
    var catalog struct {
        Fallback GenerationErrorPresentation `json:"fallback"`
        Rules []generationErrorRule `json:"rules"`
    }
    if err:=json.Unmarshal(generationErrorRulesJSON,&catalog);err!=nil { panic(err) }
    for i:=range catalog.Rules {
        for _,pattern:=range catalog.Rules[i].Patterns { catalog.Rules[i].compiled=append(catalog.Rules[i].compiled,regexp.MustCompile(pattern)) }
    }
    return catalog
}()

// 只遍历错误相关字段；请求输入、提示词、URL 和张量数据不作为错误依据。
func generationErrorText(value any, depth int) string {
    if depth>8 { return "" }
    switch v:=value.(type) {
    case string:
        v=strings.TrimSpace(v)
        if strings.HasPrefix(v,"{") || strings.HasPrefix(v,"[") {
            var parsed any
            if len(v)<=2<<20 && json.Unmarshal([]byte(v),&parsed)==nil { return generationErrorText(parsed,depth+1) }
            return ""
        }
        if len(v)>32768 { v=v[:32768] }
        return v
    case map[string]any:
        parts:=[]string{}
        for _,key:=range []string{"code","error_code","data","exception_type","exception_message","error","error_detail","detail","message","msg","reason","failMsg","failure_reason","errors","status","messages"} {
            if item,ok:=v[key];ok { parts=append(parts,generationErrorText(item,depth+1)) }
        }
        return strings.Join(parts,"\n")
    case []any:
        if len(v)==2 {
            if event,ok:=v[0].(string);ok && strings.HasPrefix(event,"execution_") {
                if event=="execution_error" { return generationErrorText(v[1],depth+1) }
                return ""
            }
        }
        parts:=[]string{}
        for i,item:=range v { if i>=64 { break };parts=append(parts,generationErrorText(item,depth+1)) }
        return strings.Join(parts,"\n")
    }
    return ""
}

// 仅在用户响应边界映射公开错误；数据库中的诊断文本和调度器判断不被改写。
func PresentGenerationError(message string, details ...string) GenerationErrorPresentation {
    inputs:=append([]string{message},details...)
    parts:=[]string{}
    for _,input:=range inputs {
        input=strings.TrimSpace(input)
        if input==generationErrorCatalog.Fallback.Message { return generationErrorCatalog.Fallback }
        for _,rule:=range generationErrorCatalog.Rules {
            if strings.Contains(input,rule.Message) { return rule.GenerationErrorPresentation }
        }
        parts=append(parts,generationErrorText(input,0))
    }
    text:=strings.ToLower(strings.Join(parts,"\n"))
    for _,rule:=range generationErrorCatalog.Rules {
        for _,pattern:=range rule.compiled {
            if pattern.MatchString(text) { return rule.GenerationErrorPresentation }
        }
    }
    return generationErrorCatalog.Fallback
}

func PublicGenerationError(message string) string {
    if strings.TrimSpace(message)=="" { return "" }
    return PresentGenerationError(message).Message
}
