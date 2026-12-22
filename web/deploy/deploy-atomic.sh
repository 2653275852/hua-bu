#!/usr/bin/env bash
# 文件职责：构建并原子切换 Web 生产版本，失败时恢复上一运行版本。

set -euo pipefail
BASE=/DATA/disk1/sun_server/canvas-dev
SOURCE_DIR="$BASE/source/web"
RUNTIME_DIR="$BASE/run/web"
SERVICE=sun-canvas-dev-web-7400.service
STAMP=$(date +%Y%m%d-%H%M%S)
RELEASE_DIR="$BASE/deployments/web-release-$STAMP"
BACKUP_DIR="$BASE/deployments/web-before-$STAMP"
[[ "$(realpath "$SOURCE_DIR")" == "$BASE/source/web" ]]
[[ "$(realpath "$RUNTIME_DIR")" == "$BASE/run/web" ]]
[[ ! -e "$SOURCE_DIR/public/prompt-media" ]]
exec 9>"$BASE/deployments/.web-publish.lock"
flock -n 9
cd "$SOURCE_DIR"
PATH="$BASE/runtime/node/bin:/usr/bin:/bin" NODE_OPTIONS=--max-old-space-size=6144 NEXT_TELEMETRY_DISABLED=1 nice -n 15 "$BASE/runtime/node/bin/node" node_modules/next/dist/bin/next build --webpack
mkdir -p "$RELEASE_DIR/.next/static"
cp -a .next/standalone/. "$RELEASE_DIR/"
cp -a .next/static/. "$RELEASE_DIR/.next/static/"
cp -a public "$RELEASE_DIR/public"
chown -R sun_server:sun_server "$RELEASE_DIR"
systemctl stop "$SERVICE"
rollback() {
 systemctl stop "$SERVICE" || true
 if [[ -d "$BACKUP_DIR" ]]; then
  if [[ -d "$RUNTIME_DIR" ]]; then mv "$RUNTIME_DIR" "$BASE/deployments/web-failed-$STAMP"; fi
  mv "$BACKUP_DIR" "$RUNTIME_DIR"
 fi
 systemctl start "$SERVICE" || true
}
trap rollback ERR
mv "$RUNTIME_DIR" "$BACKUP_DIR"
mv "$RELEASE_DIR" "$RUNTIME_DIR"
systemctl start "$SERVICE"
curl --retry 15 --retry-connrefused --retry-delay 1 --max-time 8 -fsS http://127.0.0.1:7400/huabu/ >/dev/null
trap - ERR
echo "Development web deployed to 7400."
