# 将预处理后的提示词导入服务器数据库并复制本地图片；导入前生成数据库备份，可重复运行而不重复插入记录。

import datetime
import json
import pathlib
import re
import shutil
import sqlite3

root = pathlib.Path(__file__).resolve().parents[2]
work = root / '.codex' / 'prompt-migration'
prepared = json.loads((work / 'prepared-prompts.json').read_text(encoding='utf-8'))
source_media = root / 'tigerowo-infinite-canvas-web' / 'public' / 'prompt-media'
target_media = root / 'qingyang项目' / 'tigerowo-infinite-canvas-web' / '.next' / 'standalone' / 'public' / 'prompt-media'
# 运行包读取 standalone 下的静态目录，因此把已下载素材同步到该位置。
shutil.copytree(source_media, target_media, dirs_exist_ok=True)
db = root / 'qingyang项目' / 'tigerowo-infinite-canvas-api' / 'data' / 'infinite-canvas.db'
connection = sqlite3.connect(db, timeout=30)
backup = work / ('before-prompts-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '.db')
# SQLite backup API 在同一连接快照数据库，避免直接复制时遗漏 WAL 中的数据。
with sqlite3.connect(backup) as destination:
    connection.backup(destination)
columns = ['id','title','cover_url','prompt','tags','category','pinned','pin_order','preview','created_at','updated_at']
missing = []
with connection:
    for row in prepared['rows']:
        # 已存在记录仅在正文仍匹配源数据时更新图片/预览，保留管理员对正文的后续编辑。
        connection.execute('INSERT INTO prompts (' + ','.join(columns) + ') VALUES (' + ','.join('?' for _ in columns) + ') ON CONFLICT(id) DO NOTHING', [row.get(key) if row.get(key) is not None else (0 if key in ['pinned','pin_order'] else '') for key in columns])
        connection.execute('UPDATE prompts SET cover_url=?, preview=? WHERE id=? AND prompt=?', [row.get('cover_url') or '', row.get('preview') or '', row['id'], row['prompt']])
        refs = [row.get('cover_url') or ''] + re.findall('/prompt-media/[a-zA-Z0-9/_.-]+', row.get('preview') or '')
        for ref in refs:
            if ref.startswith('/prompt-media/') and not (target_media / ref.removeprefix('/prompt-media/')).is_file():
                missing.append(ref)
report = {'total':connection.execute('select count(*) from prompts').fetchone()[0], 'imported_rows':len(prepared['rows']), 'categories':connection.execute('select category,count(*) from prompts group by category').fetchall(), 'missing_local_media':sorted(set(missing)), 'image_download_failures':prepared['image_failures'], 'backup':str(backup)}
report['local_covers'] = connection.execute("select count(*) from prompts where cover_url like '/prompt-media/%'").fetchone()[0]
report['external_covers'] = connection.execute("select count(*) from prompts where cover_url like 'http%'").fetchone()[0]
report['media_files'] = sum(path.is_file() for path in target_media.rglob('*'))
report['integrity'] = connection.execute('pragma quick_check').fetchone()[0]
(db.parent / 'prompt-image-download-failures.json').write_text(json.dumps(prepared['image_failures'],ensure_ascii=False,indent=2),encoding='utf-8')
(work / 'import-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({key:value for key,value in report.items() if key not in ['image_download_failures','missing_local_media']},ensure_ascii=False))
print(json.dumps({'missing_local_media':len(missing),'image_download_failures':len(prepared['image_failures'])}))
