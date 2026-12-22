# 关闭服务器的个人自定义模型渠道开关；修改前备份数据库，并保留同一 public 文档中的其他设置。

import datetime
import json
import pathlib
import sqlite3

root = pathlib.Path(__file__).resolve().parents[2]
database = root / 'qingyang项目' / 'tigerowo-infinite-canvas-api' / 'data' / 'infinite-canvas.db'
backup_dir = root / '.codex' / 'model-permission-fix'
backup_dir.mkdir(parents=True, exist_ok=True)
connection = sqlite3.connect(database, timeout=30)
backup = backup_dir / ('before-disable-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S') + '.db')
with sqlite3.connect(backup) as destination:
    connection.backup(destination)
row = connection.execute('SELECT key,value FROM settings WHERE key=?', ('public',)).fetchone()
if row is None:
    raise RuntimeError('Missing public settings row')
settings = json.loads(row[1])
# 只改 allowCustomChannel，不重建 modelChannel，避免覆盖默认模型和其他功能开关。
settings.setdefault('modelChannel', {})['allowCustomChannel'] = False
with connection:
    connection.execute('UPDATE settings SET value=?,updated_at=? WHERE key=?', (json.dumps(settings, ensure_ascii=False), datetime.datetime.now().astimezone().isoformat(), row[0]))
print(json.dumps({'allowCustomChannel':False,'allowUserRemoteChannel':settings['modelChannel'].get('allowUserRemoteChannel'),'backup':str(backup)}))
