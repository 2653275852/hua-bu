package studio

import (
	"errors"
	"fmt"
	driver "github.com/go-sql-driver/mysql"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"strings"
	"time"
)

const DatabaseName = "canvas_studio_20261225"

// Open accepts only the newly provisioned database, never either legacy DB.
func Open(dsn string) (*gorm.DB, error) {
	c, err := driver.ParseDSN(dsn)
	if err != nil || c.DBName != DatabaseName {
		return nil, fmt.Errorf("STUDIO_DATABASE_DSN must explicitly select %s", DatabaseName)
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		return nil, errors.New("cannot connect to the isolated studio database")
	}
	sql, err := db.DB()
	if err != nil {
		return nil, err
	}
	sql.SetMaxOpenConns(12)
	sql.SetConnMaxLifetime(3 * time.Minute)
	err = db.AutoMigrate(&Account{}, &Session{}, &Project{}, &Artifact{}, &Message{}, &Run{}, &Event{}, &Layout{}, &MediaJob{})
	return db, err
}
func policy(scene string) (scenePolicy, error) {
	switch scene {
	case "drama":
		return dramaPolicy(), nil
	case "marketing":
		return marketingPolicy(), nil
	}
	return scenePolicy{}, errors.New("未知业务类型")
}
func stageIndex(p scenePolicy, s string) int {
	for i, v := range p.Stages {
		if v == s {
			return i
		}
	}
	return -1
}
func activeRun(tx *gorm.DB, id string) bool {
	var n int64
	tx.Model(&Run{}).Where("project_id = ? AND status IN ?", id, []string{"queued", "running", "waiting_media"}).Count(&n)
	return n > 0
}
func addEvent(tx *gorm.DB, pid, rid, kind, data string) error {
	return tx.Create(&Event{ProjectID: pid, RunID: rid, Kind: kind, Data: data}).Error
}
func (s *Server) snapshot(account, id string) (Snapshot, error) {
	var out Snapshot
	if err := s.DB.Where("id = ? AND account_id = ?", id, account).First(&out.Project).Error; err != nil {
		return out, errors.New("项目不存在")
	}
	out.Brief = []byte(out.Project.Data)
	if !strings.HasPrefix(out.Project.Data, "{") {
		out.Brief = []byte("{}")
	}
	queries := []struct {
		dest  any
		model any
		order string
	}{{&out.Artifacts, &Artifact{}, "created_at ASC"}, {&out.Messages, &Message{}, "id ASC"}, {&out.Runs, &Run{}, "created_at DESC"}, {&out.Jobs, &MediaJob{}, "created_at ASC"}, {&out.Layout, &Layout{}, "artifact_id ASC"}}
	for _, q := range queries {
		if err := s.DB.Model(q.model).Where("project_id = ?", id).Order(q.order).Find(q.dest).Error; err != nil {
			return out, err
		}
	}
	return out, nil
}
