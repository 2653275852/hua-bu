package studio

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

type Server struct {
	DB    *gorm.DB
	Model ModelClient
	Media MediaClient
}

func id() string {
	b := make([]byte, 20)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}
func digest(s string) string { v := sha256.Sum256([]byte(s)); return hex.EncodeToString(v[:]) }
func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	d := json.NewDecoder(r.Body)
	return d.Decode(v)
}
func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		send(w, 200, map[string]any{"ok": true, "database": DatabaseName, "runtime": "server"})
	})
	m.HandleFunc("POST /auth/register", s.register)
	m.HandleFunc("POST /auth/login", s.login)
	m.HandleFunc("POST /auth/logout", s.withAccount(func(w http.ResponseWriter, r *http.Request, a string) {
		s.DB.Delete(&Session{}, "hash = ?", digest(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))
		send(w, 200, true)
	}))
	m.HandleFunc("GET /projects", s.withAccount(s.list))
	m.HandleFunc("POST /projects", s.withAccount(s.create))
	m.HandleFunc("GET /projects/{id}", s.withAccount(func(w http.ResponseWriter, r *http.Request, a string) {
		v, e := s.snapshot(a, r.PathValue("id"))
		if e != nil {
			send(w, 404, map[string]string{"error": "项目不存在"})
			return
		}
		send(w, 200, v)
	}))
	m.HandleFunc("POST /projects/{id}/commands", s.withAccount(s.command))
	m.HandleFunc("PATCH /projects/{id}/presentation", s.withAccount(s.presentation))
	m.HandleFunc("GET /projects/{id}/events", s.withAccount(s.events))
	return m
}
func (s *Server) withAccount(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		var session Session
		if token == "" || s.DB.Where("hash = ? AND expires_at > ?", digest(token), time.Now()).First(&session).Error != nil {
			send(w, 401, map[string]string{"error": "请登录新版创作工作台"})
			return
		}
		next(w, r, session.AccountID)
	}
}
func (s *Server) credentials(w http.ResponseWriter, r *http.Request) (string, string, error) {
	var in struct{ Username, Password string }
	if decode(w, r, &in) != nil {
		return "", "", errors.New("账号格式错误")
	}
	in.Username = strings.TrimSpace(in.Username)
	if utf8.RuneCountInString(in.Username) < 2 || utf8.RuneCountInString(in.Username) > 40 || len(in.Password) < 8 || len(in.Password) > 72 {
		return "", "", errors.New("账号需2至40字，密码需8至72字节")
	}
	return in.Username, in.Password, nil
}
func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	u, p, e := s.credentials(w, r)
	if e != nil {
		send(w, 400, map[string]string{"error": e.Error()})
		return
	}
	hash, e := bcrypt.GenerateFromPassword([]byte(p), bcrypt.DefaultCost)
	if e != nil {
		send(w, 500, map[string]string{"error": "无法创建账号"})
		return
	}
	a := Account{ID: id(), Username: u, PasswordHash: string(hash)}
	if s.DB.Create(&a).Error != nil {
		send(w, 409, map[string]string{"error": "账号已存在或暂时无法创建"})
		return
	}
	s.issue(w, a)
}
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	u, p, e := s.credentials(w, r)
	if e != nil {
		send(w, 400, map[string]string{"error": e.Error()})
		return
	}
	var a Account
	if s.DB.Where("username = ?", u).First(&a).Error != nil || bcrypt.CompareHashAndPassword([]byte(a.PasswordHash), []byte(p)) != nil {
		send(w, 401, map[string]string{"error": "账号或密码错误"})
		return
	}
	s.issue(w, a)
}
func (s *Server) issue(w http.ResponseWriter, a Account) {
	token := id() + id()
	if s.DB.Create(&Session{Hash: digest(token), AccountID: a.ID, ExpiresAt: time.Now().Add(7 * 24 * time.Hour)}).Error != nil {
		send(w, 500, map[string]string{"error": "会话创建失败"})
		return
	}
	send(w, 200, map[string]any{"token": token, "account": a})
}
func (s *Server) list(w http.ResponseWriter, r *http.Request, a string) {
	var ps []Project
	if s.DB.Where("account_id = ?", a).Order("updated_at DESC").Find(&ps).Error != nil {
		send(w, 500, map[string]string{"error": "项目读取失败"})
		return
	}
	send(w, 200, ps)
}
func (s *Server) create(w http.ResponseWriter, r *http.Request, a string) {
	var in struct {
		Title, Scene, View, Prompt string
		Brief                      json.RawMessage
	}
	if decode(w, r, &in) != nil {
		send(w, 400, map[string]string{"error": "项目格式错误"})
		return
	}
	pol, e := policy(in.Scene)
	if e != nil {
		send(w, 400, map[string]string{"error": e.Error()})
		return
	}
	if in.View != "canvas" {
		in.View = "chat"
	}
	if len(in.Brief) == 0 {
		in.Brief = []byte("{}")
	}
	var brief map[string]any
	if json.Unmarshal(in.Brief, &brief) != nil || brief == nil {
		send(w, 400, map[string]string{"error": "制作需求必须为对象"})
		return
	}
	var briefData string
	if in.Scene == "drama" {
		briefData, e = dramaBrief(in.Brief)
	} else {
		briefData, e = marketingBrief(in.Brief)
	}
	if e != nil {
		send(w, 400, map[string]string{"error": "制作需求字段格式错误"})
		return
	}
	if in.Title == "" {
		in.Title = map[string]string{"drama": "短剧项目", "marketing": "营销广告"}[in.Scene]
	}
	if utf8.RuneCountInString(in.Title) > 120 {
		send(w, 400, map[string]string{"error": "项目名称过长"})
		return
	}
	p := Project{ID: id(), AccountID: a, Title: in.Title, Scene: in.Scene, Stage: pol.Stages[0], View: in.View, Data: briefData}
	e = s.DB.Transaction(func(tx *gorm.DB) error {
		if e := tx.Create(&p).Error; e != nil {
			return e
		}
		if strings.TrimSpace(in.Prompt) != "" {
			_, e := enqueue(tx, p, in.Prompt, id())
			return e
		}
		return nil
	})
	if e != nil {
		send(w, 500, map[string]string{"error": "创建项目失败"})
		return
	}
	send(w, 201, p)
}

type commandInput struct {
	Type       string `json:"type"`
	Text       string `json:"text"`
	Target     string `json:"target"`
	ArtifactID string `json:"artifactId"`
	RequestID  string `json:"requestId"`
	Revision   uint64 `json:"revision"`
}

func enqueue(tx *gorm.DB, p Project, text, request string) (Run, error) {
	key := digest(p.ID + ":" + request)
	var existing Run
	if tx.Where("request_id = ?", key).First(&existing).Error == nil {
		return existing, nil
	}
	if activeRun(tx, p.ID) {
		return Run{}, errors.New("项目正在执行，请等待或停止当前任务")
	}
	if strings.TrimSpace(text) == "" {
		return Run{}, errors.New("请输入制作要求")
	}
	var history []Message
	if err := tx.Where("project_id = ?", p.ID).Order("id DESC").Limit(16).Find(&history).Error; err != nil {
		return Run{}, err
	}
	protocol := []map[string]any{}
	for i := len(history) - 1; i >= 0; i-- {
		protocol = append(protocol, map[string]any{"role": history[i].Role, "content": history[i].Content})
	}
	protocol = append(protocol, map[string]any{"role": "user", "content": text})
	transcript, _ := json.Marshal(protocol)
	run := Run{ID: id(), ProjectID: p.ID, RequestID: key, Status: "queued", Transcript: string(transcript), LeaseUntil: time.Unix(0, 0).UTC()}
	if err := tx.Create(&run).Error; err != nil {
		return run, err
	}
	if err := tx.Create(&Message{ProjectID: p.ID, Role: "user", Content: text}).Error; err != nil {
		return run, err
	}
	return run, addEvent(tx, p.ID, run.ID, "queued", "任务已在后端排队")
}
func (s *Server) command(w http.ResponseWriter, r *http.Request, a string) {
	var in commandInput
	if decode(w, r, &in) != nil || in.RequestID == "" || len(in.RequestID) > 100 {
		send(w, 400, map[string]string{"error": "缺少有效请求ID"})
		return
	}
	pid := r.PathValue("id")
	var result any
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		var p Project
		if tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND account_id = ?", pid, a).First(&p).Error != nil {
			return errors.New("项目不存在")
		}
		if in.Type == "message" {
			run, e := enqueue(tx, p, in.Text, in.RequestID)
			result = run
			return e
		}
		if in.Type == "cancel" {
			if e := tx.Model(&Run{}).Where("project_id = ? AND status IN ?", pid, []string{"queued", "running", "waiting_media"}).Updates(map[string]any{"status": "cancelled", "lease": ""}).Error; e != nil {
				return e
			}
			return addEvent(tx, pid, "", "cancelled", "已停止后续编排；已经提交的媒体任务继续查询原任务，不重复提交")
		}
		if activeRun(tx, pid) {
			return errors.New("请先等待或停止当前任务，再调整制作阶段")
		}
		if p.Revision != in.Revision {
			return errors.New("项目版本已更新，请刷新成果后重试")
		}
		pol, _ := policy(p.Scene)
		i := stageIndex(pol, p.Stage)
		switch in.Type {
		case "authorize":
			if stageIndex(pol, in.Target) < i {
				return errors.New("授权终点不能早于当前阶段")
			}
			p.AuthorizedThrough = in.Target
		case "manual":
			p.AuthorizedThrough = ""
		case "revise":
			target := stageIndex(pol, in.Target)
			if target < 0 || target > i {
				return errors.New("只能回到当前或已进行的阶段")
			}
			p.Stage = in.Target
			p.AuthorizedThrough = ""
			if e := tx.Model(&Artifact{}).Where("project_id = ? AND stage IN ?", pid, pol.Stages[target:]).Update("approved", false).Error; e != nil {
				return e
			}
		case "approve":
			if e := requireStageMedia(tx, p); e != nil {
				return e
			}
			var latest Artifact
			if tx.Where("project_id = ? AND stage = ?", pid, p.Stage).Order("version DESC").First(&latest).Error != nil || latest.ID != in.ArtifactID {
				return errors.New("请审核当前阶段的最新成果")
			}
			if e := tx.Model(&latest).Update("approved", true).Error; e != nil {
				return e
			}
			p.AuthorizedThrough = ""
			if i < len(pol.Stages)-1 {
				p.Stage = pol.Stages[i+1]
			}
		default:
			return errors.New("未知项目操作")
		}
		p.Revision++
		if e := tx.Save(&p).Error; e != nil {
			return e
		}
		result = p
		if e := addEvent(tx, pid, "", "stage_changed", p.Stage); e != nil {
			return e
		}
		if in.Type == "authorize" || in.Type == "approve" && i < len(pol.Stages)-1 {
			run, e := enqueue(tx, p, "按已确认的项目要求继续当前制作阶段。", in.RequestID)
			result = run
			return e
		}
		return nil
	})
	if err != nil {
		send(w, 409, map[string]string{"error": err.Error()})
		return
	}
	send(w, 200, result)
}
func (s *Server) presentation(w http.ResponseWriter, r *http.Request, a string) {
	var in struct {
		View   string   `json:"view"`
		Layout []Layout `json:"layout"`
	}
	if decode(w, r, &in) != nil || (in.View != "chat" && in.View != "canvas") {
		send(w, 400, map[string]string{"error": "展示方式无效"})
		return
	}
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		var p Project
		if tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND account_id = ?", r.PathValue("id"), a).First(&p).Error != nil {
			return errors.New("项目不存在")
		}
		if e := tx.Model(&p).Update("view", in.View).Error; e != nil {
			return e
		}
		for _, v := range in.Layout {
			var n int64
			tx.Model(&Artifact{}).Where("id = ? AND project_id = ?", v.ArtifactID, p.ID).Count(&n)
			if n == 0 {
				return errors.New("布局引用不存在的成果")
			}
			v.ProjectID = p.ID
			if e := tx.Save(&v).Error; e != nil {
				return e
			}
		}
		return addEvent(tx, p.ID, "", "presentation_changed", in.View)
	})
	if err != nil {
		send(w, 400, map[string]string{"error": err.Error()})
		return
	}
	send(w, 200, true)
}
func (s *Server) events(w http.ResponseWriter, r *http.Request, a string) {
	var n int64
	pid := r.PathValue("id")
	s.DB.Model(&Project{}).Where("id = ? AND account_id = ?", pid, a).Count(&n)
	if n == 0 {
		send(w, 404, map[string]string{"error": "项目不存在"})
		return
	}
	var events []Event
	s.DB.Where("project_id = ? AND id > ?", pid, r.URL.Query().Get("after")).Order("id ASC").Limit(200).Find(&events)
	send(w, 200, events)
}
