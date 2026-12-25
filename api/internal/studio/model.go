// Package studio is the isolated, server-owned creation runtime. It never imports
// the legacy repository or reads DATABASE_DSN.
package studio

import (
	"encoding/json"
	"time"
)

type Account struct {
	ID           string `json:"id" gorm:"primaryKey;size:40"`
	Username     string `json:"username" gorm:"uniqueIndex;size:80"`
	PasswordHash string `json:"-"`
}
type Session struct {
	Hash      string `gorm:"primaryKey;size:64"`
	AccountID string `gorm:"index;size:40"`
	ExpiresAt time.Time
}
type Project struct {
	ID                string `json:"id" gorm:"primaryKey;size:40"`
	AccountID         string `json:"-" gorm:"index;size:40"`
	Title             string `json:"title"`
	Scene             string `json:"scene"`
	Stage             string `json:"stage"`
	AuthorizedThrough string `json:"authorizedThrough"`
	View              string `json:"view"`
	Revision          uint64 `json:"revision"`
	// Data contains business state, not conversation-derived guesses or layout.
	Data      string    `json:"-" gorm:"type:longtext"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}
type Artifact struct {
	ID        string    `json:"id" gorm:"primaryKey;size:40"`
	ProjectID string    `json:"projectId" gorm:"index;size:40"`
	Stage     string    `json:"stage"`
	Kind      string    `json:"kind"`
	Title     string    `json:"title"`
	Content   string    `json:"content" gorm:"type:longtext"`
	Version   int       `json:"version"`
	Approved  bool      `json:"approved"`
	CreatedAt time.Time `json:"createdAt"`
}
type Message struct {
	ID        uint64    `json:"id" gorm:"primaryKey;autoIncrement"`
	ProjectID string    `json:"-" gorm:"index;size:40"`
	Role      string    `json:"role"`
	Content   string    `json:"content" gorm:"type:longtext"`
	CreatedAt time.Time `json:"createdAt"`
}
type Run struct {
	ID         string    `json:"id" gorm:"primaryKey;size:40"`
	ProjectID  string    `json:"projectId" gorm:"index;size:40"`
	RequestID  string    `json:"requestId" gorm:"uniqueIndex:studio_request;size:100"`
	Status     string    `json:"status" gorm:"index;size:30"`
	Error      string    `json:"error,omitempty" gorm:"type:text"`
	Transcript string    `json:"-" gorm:"type:longtext"`
	Steps      int       `json:"steps"`
	Lease      string    `json:"-" gorm:"size:40"`
	LeaseUntil time.Time `json:"-"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}

// Event is the durable UI stream; polling/reconnection does not execute work.
type Event struct {
	ID        uint64    `json:"id" gorm:"primaryKey;autoIncrement"`
	ProjectID string    `json:"-" gorm:"index;size:40"`
	RunID     string    `json:"runId" gorm:"size:40"`
	Kind      string    `json:"kind"`
	Data      string    `json:"data" gorm:"type:longtext"`
	CreatedAt time.Time `json:"createdAt"`
}
type Layout struct {
	ProjectID  string  `json:"-" gorm:"primaryKey;size:40"`
	ArtifactID string  `json:"artifactId" gorm:"primaryKey;size:40"`
	X          float64 `json:"x"`
	Y          float64 `json:"y"`
}

// MediaJob records submission intent before dispatch. Unknown submissions are
// reconciled by client ID and are never blindly submitted a second time.
type MediaJob struct {
	ID         string    `json:"id" gorm:"primaryKey;size:100"`
	ProjectID  string    `json:"projectId" gorm:"index;size:40"`
	RunID      string    `json:"runId" gorm:"index;size:40"`
	Stage      string    `json:"stage"`
	Kind       string    `json:"kind"`
	Prompt     string    `json:"prompt" gorm:"type:longtext"`
	Context    string    `json:"-" gorm:"type:longtext"`
	Submitted  *bool     `json:"submitted"`
	Status     string    `json:"status" gorm:"index;size:30"`
	UpstreamID string    `json:"upstreamId"`
	Result     string    `json:"result,omitempty" gorm:"type:longtext"`
	Error      string    `json:"error,omitempty" gorm:"type:text"`
	CreatedAt  time.Time `json:"createdAt"`
	UpdatedAt  time.Time `json:"updatedAt"`
}
type Snapshot struct {
	Project   Project         `json:"project"`
	Brief     json.RawMessage `json:"brief"`
	Artifacts []Artifact      `json:"artifacts"`
	Messages  []Message       `json:"messages"`
	Runs      []Run           `json:"runs"`
	Jobs      []MediaJob      `json:"jobs"`
	Layout    []Layout        `json:"layout"`
}
