// 文件职责：定义列表接口共用的筛选和分页参数，并统一规范页码、单页大小和偏移量。
package model

const MaxPageSize = 500

// Query 是列表接口共享的筛选/分页输入；Normalize 使用从 1 开始的页码并限制单页最多 MaxPageSize 条。
type Query struct {
	Keyword  string
	Date     string
	Tags     []string
	Category string
	Type     string
	Page     int
	PageSize int
}

func (q *Query) Normalize() {
	if q.Page < 1 {
		q.Page = 1
	}
	if q.PageSize < 1 {
		q.PageSize = 20
	}
	if q.PageSize > MaxPageSize {
		q.PageSize = MaxPageSize
	}
}

func (q *Query) Offset() int {
	return (q.Page - 1) * q.PageSize
}
