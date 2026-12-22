package handler
import("net/http";"github.com/tigerowo/infinite-canvas/service")
func UserGenerationHistory(w http.ResponseWriter,r *http.Request){user,ok:=service.UserFromContext(r.Context());if !ok{FailWithStatus(w,401,"请先登录");return};result,err:=service.UserGenerationHistory(user.ID,parseQuery(r),r.URL.Query().Get("status"),r.URL.Query().Get("sourceId"));if err!=nil{FailError(w,err);return};OK(w,result)}
// 始终以当前登录用户作为查询范围，并把不存在和不属于该用户的记录统一返回 404，避免泄漏其他人的生成记录。
func UserGenerationHistoryDetail(w http.ResponseWriter,r *http.Request,kind,id string){user,ok:=service.UserFromContext(r.Context());if !ok{FailWithStatus(w,401,"请先登录");return};result,err:=service.UserGenerationHistoryDetail(user.ID,kind,id);if err!=nil{FailWithStatus(w,404,"记录不存在或无权访问");return};OK(w,result)}
