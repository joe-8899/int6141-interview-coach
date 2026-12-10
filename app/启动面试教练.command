#!/bin/zsh
cd "${0:A:h}"
APP_NODE="/Users/joe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
if [[ ! -x "$APP_NODE" ]]; then APP_NODE="$(command -v node)"; fi
if [[ -z "$APP_NODE" ]]; then print '未找到Node.js，请安装Node.js 22以上再启动。'; read; exit 1; fi
"$APP_NODE" server.mjs
