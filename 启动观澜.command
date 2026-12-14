#!/bin/zsh
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  print '需要 Node.js 20 或更新版本：https://nodejs.org/'
  read '?按回车关闭'
  exit 1
fi
if curl -fsS --max-time 2 http://127.0.0.1:4318/api/health 2>/dev/null | grep -q 'guanlan-market-lens'; then
  open http://localhost:4318
  exit 0
fi
print '正在启动观澜。保留这个窗口即可持续使用；按 Control+C 关闭服务。'
node server.mjs &
market_lens_pid=$!
trap 'kill "$market_lens_pid" 2>/dev/null' EXIT INT TERM
sleep 1
if kill -0 "$market_lens_pid" 2>/dev/null; then
  open http://localhost:4318
  wait "$market_lens_pid"
else
  read '?启动未完成，请查看上方提示。按回车关闭'
fi
