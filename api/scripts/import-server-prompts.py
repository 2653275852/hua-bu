# 从旧 SQLite 和当前服务器 MySQL 汇总提示词与图片，生成后续导入脚本使用的准备文件。

import base64
import concurrent.futures
import hashlib
import json
import pathlib
import re
import sqlite3
import subprocess
import sys
import tarfile
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
WORK = ROOT / '.codex' / 'prompt-migration'
MEDIA = ROOT / 'tigerowo-infinite-canvas-web' / 'public' / 'prompt-media'
DEPLOY_MEDIA = ROOT / 'qingyang项目' / 'tigerowo-infinite-canvas-web' / '.next' / 'standalone' / 'public' / 'prompt-media'
DB = ROOT / 'qingyang项目' / 'tigerowo-infinite-canvas-api' / 'data' / 'infinite-canvas.db'
SSH = ['ssh.exe', '-i', str(pathlib.Path.home() / '.ssh' / 'server_27_159_92_156'), '-o', 'BatchMode=yes', 'root@27.159.92.156', 'python3', '-']
# 导出旧版本提示词，并与当前线上 MySQL 数据一并读取，避免迁移时覆盖线上已有内容。
REMOTE = r'''
import sqlite3,json,os,re,subprocess
p='/data2/sun-server/infinite-canvas-video/data/infinite-canvas.db'
c=sqlite3.connect('file:'+p+'?mode=ro',uri=True);c.row_factory=sqlite3.Row
old=[dict(r) for r in c.execute('select * from prompts')];c.close()
values={}
for line in open('/data2/sun-server/tigerowo-infinite-canvas/.env'):
 if '=' in line and not line.lstrip().startswith('#'):
  k,v=line.strip().split('=',1);values[k]=v.strip().strip(chr(34)).strip(chr(39))
m=re.match(r'([^:]+):(.*?)@tcp\(([^)]+)\)/([^?]+)',values['DATABASE_DSN'])
user,pw,hp,db=m.groups();host,sep,port=hp.rpartition(':');env=os.environ.copy();env['MYSQL_PWD']=pw
fields=['id','title','cover_url','prompt','tags','category','preview','created_at','updated_at','pinned','pin_order']
sql='SELECT JSON_OBJECT('+','.join(chr(39)+f+chr(39)+','+f for f in fields)+') FROM prompts'
r=subprocess.run(['mysql','--default-character-set=utf8mb4','-h',host or hp,'-P',port or '3306','-u',user,db,'-N','-B','--raw','-e',sql],env=env,capture_output=True,text=True,check=True)
current=[json.loads(line) for line in r.stdout.splitlines()]
print(json.dumps({'old':old,'current':current},ensure_ascii=False))
'''

def export():
    WORK.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(SSH, input=REMOTE.encode(), capture_output=True, check=True)
    data = json.loads(result.stdout)
    (WORK / 'server-prompts-original.json').write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({'exported': {k: len(v) for k, v in data.items()}}, ensure_ascii=False), flush=True)
    return data

def normalize(value):
    return re.sub(r'\s+', ' ', value or '').strip()

def prepare(data):
    merged = {row['id']: dict(row) for row in data['current']}
    text_index = {normalize(row['prompt']): row for row in data['current']}
    for row in data['old']:
        current = merged.get(row['id'])
        if current and normalize(current['prompt']) == normalize(row['prompt']):
            continue
        row = dict(row)
        matching = text_index.get(normalize(row['prompt']))
        if matching and str(matching.get('cover_url', '')).startswith('/prompt-media/'):
            row['cover_url'] = matching['cover_url']
            row['preview'] = matching.get('preview', '')
        if current:
            # ID 冲突且正文不同，保留旧记录并追加正文哈希，避免静默覆盖线上版本。
            row['id'] += '-legacy-' + hashlib.sha256(row['prompt'].encode()).hexdigest()[:8]
        merged[row['id']] = row
    urls = set()
    for row in merged.values():
        cover = row.get('cover_url') or ''
        if cover.startswith(('https://', 'http://')):
            urls.add(cover)
        urls.update(re.findall(r'!\[[^\]]*\]\((https?://[^\s)]+)\)', row.get('preview') or ''))
    existing = {p.stem: p for p in MEDIA.rglob('*') if p.is_file()}
    # prepare-only 只生成初步合并文件；finalize 使用已下载的本地图片缓存将远程 URL 改成本地静态路径。
    if '--prepare-only' in sys.argv or '--finalize' in sys.argv:
        failures = []
        if '--finalize' in sys.argv:
            mappings = {}
            for url in urls:
                digest = hashlib.sha256(url.encode()).hexdigest()
                if digest in existing:
                    mappings[url] = '/prompt-media/' + existing[digest].relative_to(MEDIA).as_posix()
                else:
                    failures.append({'url': url, 'error': 'Source unavailable, forbidden, reset, or timed out during migration'})
            for row in merged.values():
                row['cover_url'] = mappings.get(row.get('cover_url'), row.get('cover_url'))
                for url in re.findall(r'!\[[^\]]*\]\((https?://[^\s)]+)\)', row.get('preview') or ''):
                    if url in mappings:
                        row['preview'] = row['preview'].replace(url, mappings[url])
        output = {'rows': list(merged.values()), 'image_failures': [], 'source_counts': {k: len(v) for k,v in data.items()}}
        output['image_failures'] = failures
        (WORK / 'prepared-prompts.json').write_text(json.dumps(output, ensure_ascii=False), encoding='utf-8')
        print(json.dumps({'initial_prepared_rows': len(merged)}), flush=True)
        return
    def fetch(url):
        digest = hashlib.sha256(url.encode()).hexdigest()
        if digest in existing:
            return url, '/prompt-media/' + existing[digest].relative_to(MEDIA).as_posix(), None
        try:
            request = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(request, timeout=35) as response:
                content_type = response.headers.get_content_type()
                body = response.read()
            extensions = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif'}
            if content_type not in extensions or len(body) < 32:
                raise ValueError('invalid image content: ' + content_type)
            relative = pathlib.Path(digest[:2]) / (digest + extensions[content_type])
            path = MEDIA / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
            return url, '/prompt-media/' + relative.as_posix(), None
        except Exception as error:
            return url, None, str(error)
    cached_mappings = {}
    for url in list(urls):
        digest = hashlib.sha256(url.encode()).hexdigest()
        if digest in existing:
            cached_mappings[url] = '/prompt-media/' + existing[digest].relative_to(MEDIA).as_posix()
    urls.difference_update(cached_mappings)
    print(json.dumps({'uncached_urls': len(urls), 'reused_url_cache': len(cached_mappings)}), flush=True)
    # 图片由服务器侧并发抓取，再通过单个 tar 包传回，避免本机逐条访问来源站造成长时间网络等待。
    remote_script = r'''
import concurrent.futures,hashlib,json,pathlib,urllib.request,time,tarfile,socket
socket.setdefaulttimeout(5)
root=pathlib.Path('/tmp/canvas-prompt-export-20261123');media=root/'media';media.mkdir(parents=True,exist_ok=True)
urls=URLS
def fetch(url):
 digest=hashlib.sha256(url.encode()).hexdigest()
 for attempt in range(1):
  try:
   with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=5) as response:
    kind=response.headers.get_content_type();body=response.read()
   ext={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','image/gif':'.gif','image/avif':'.avif'}.get(kind)
   if not ext or len(body)<32: raise ValueError('invalid image '+kind)
   relative=pathlib.Path(digest[:2])/(digest+ext);p=media/relative;p.parent.mkdir(exist_ok=True);p.write_bytes(body)
   return url,'/prompt-media/'+relative.as_posix(),None
  except Exception as e: error=str(e)
 return url,None,error
results=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=32) as pool:
 for i,future in enumerate(concurrent.futures.as_completed([pool.submit(fetch,url) for url in urls]),1):
  result=future.result()
  results.append(result)
  if i%25==0: print(json.dumps({'server_images':i,'total':len(urls),'failed':sum(not r[1] for r in results)}),flush=True)
(root/'results.json').write_text(json.dumps(results),encoding='utf-8')
with tarfile.open(str(root)+'.tar','w') as tar:
 tar.add(media,arcname='media');tar.add(root/'results.json',arcname='results.json')
print(json.dumps({'archive':str(root)+'.tar','failed':sum(not r[1] for r in results)}),flush=True)
'''.replace('URLS', repr(sorted(urls)))
    remote = subprocess.run(SSH, input=remote_script.encode(), check=True)
    archive = WORK / 'server-images.tar'
    subprocess.run(['scp.exe', '-i', str(pathlib.Path.home() / '.ssh' / 'server_27_159_92_156'), 'root@27.159.92.156:/tmp/canvas-prompt-export-20261123.tar', str(archive)], check=True)
    extracted = WORK / 'images'
    with tarfile.open(archive) as tar:
        tar.extractall(extracted, filter='data')
    mappings = dict(cached_mappings)
    failures = []
    import shutil
    for file in (extracted / 'media').rglob('*'):
        if file.is_file():
            target=MEDIA/file.relative_to(extracted/'media');target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(file,target)
    results=json.loads((extracted/'results.json').read_text(encoding='utf-8'))
    if results:
        for i, (url, local, error) in enumerate(results, 1):
            if local:
                mappings[url] = local
            else:
                failures.append({'url': url, 'error': error})
            if i % 50 == 0:
                print(json.dumps({'images_processed': i, 'total': len(urls), 'failed': len(failures)}), flush=True)
    for row in merged.values():
        row['cover_url'] = mappings.get(row.get('cover_url'), row.get('cover_url'))
        preview = row.get('preview') or ''
        for url in re.findall(r'!\[[^\]]*\]\((https?://[^\s)]+)\)', preview):
            if url in mappings:
                preview = preview.replace(url, mappings[url])
        row['preview'] = preview
        row.setdefault('pinned', 0)
        row.setdefault('pin_order', 0)
    output = {'rows': list(merged.values()), 'image_failures': failures, 'localized_urls': len(mappings), 'source_counts': {k: len(v) for k,v in data.items()}}
    (WORK / 'prepared-prompts.json').write_text(json.dumps(output, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({'prepared': len(merged), 'localized_urls': len(mappings), 'image_failures': len(failures)}, ensure_ascii=False), flush=True)

if __name__ == '__main__':
    # prepare-only/finalize 复用此前导出的数据；默认执行完整导出、图片收集和准备文件生成流程。
    data = json.loads((WORK / 'server-prompts-original.json').read_text(encoding='utf-8')) if '--prepare-only' in sys.argv or '--finalize' in sys.argv else export()
    prepare(data)
