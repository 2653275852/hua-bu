package repository

import (
	"github.com/tigerowo/infinite-canvas/model"
	"gorm.io/gorm"
)

func CreateLyricAlignmentTask(t model.LyricAlignmentTask) error {
	d, e := DB()
	if e != nil {
		return e
	}
	return d.Create(&t).Error
}
func GetLyricAlignmentTask(userID, id string) (model.LyricAlignmentTask, error) {
	d, e := DB()
	var t model.LyricAlignmentTask
	if e != nil {
		return t, e
	}
	e = d.Where("user_id = ? AND id = ?", userID, id).First(&t).Error
	return t, e
}
// 只复用同一用户输入的排队、处理中或成功任务；失败任务允许用户重新发起。
func FindLyricAlignmentTask(userID, hash string) (model.LyricAlignmentTask, bool, error) {
	d, e := DB()
	var t model.LyricAlignmentTask
	if e != nil {
		return t, false, e
	}
	r := d.Where("user_id = ? AND input_hash = ? AND status IN ?", userID, hash, []string{"queued", "processing", "completed"}).Order("created_at DESC").Limit(1).Find(&t)
	return t, r.RowsAffected > 0, r.Error
}
func UpdateLyricAlignmentTask(id string, fields map[string]any) error {
	d, e := DB()
	if e != nil {
		return e
	}
	return d.Model(&model.LyricAlignmentTask{}).Where("id = ?", id).Updates(fields).Error
}
func NextLyricAlignmentTask() (model.LyricAlignmentTask, error) {
	d, e := DB()
	var t model.LyricAlignmentTask
	if e != nil {
		return t, e
	}
	r := d.Where("status = ?", "queued").Order("created_at ASC").Limit(1).Find(&t)
	e = r.Error
	if e == nil && r.RowsAffected == 0 {
		e = gorm.ErrRecordNotFound
	}
	return t, e
}
// 对齐任务不跨进程续跑；启动时将遗留 processing 任务置失败，保留原音频供用户重试。
func InterruptLyricAlignmentTasks() error {
	d, e := DB()
	if e != nil {
		return e
	}
	return d.Model(&model.LyricAlignmentTask{}).Where("status = ?", "processing").Updates(map[string]any{"status": "failed", "error": "服务重启中断了唱词对齐，可重新发起；原音频未修改"}).Error
}
// 被对齐任务引用过的源音频或提取片段需保留，供唱歌视频继续使用。
func IsSingingReferenceObject(userID, objectID string) (bool, error) {
	d, e := DB()
	if e != nil {
		return false, e
	}
	var count int64
	e = d.Model(&model.LyricAlignmentTask{}).Where("user_id = ? AND (source_object_id = ? OR result_object_id = ?)", userID, objectID, objectID).Count(&count).Error
	return count > 0, e
}
func MarkSingingReferenceObject(t model.LyricAlignmentTask) error {
	d, e := DB()
	if e != nil {
		return e
	}
	return d.Where("id = ?", t.ID).FirstOrCreate(&t).Error
}
