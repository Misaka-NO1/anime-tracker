#!/bin/bash
# 停止追番日程表后台服务

echo "正在停止追番日程表..."

# 找到并杀掉 vite 进程
VITE_PIDS=$(pgrep -f "vite.*anime-tracker" 2>/dev/null)
if [ -n "$VITE_PIDS" ]; then
    kill $VITE_PIDS 2>/dev/null
    echo "✓ 已停止 Vite 服务 (PID: $VITE_PIDS)"
else
    # 兜底：杀掉占用 3000/3001 的 node 进程
    for port in 3000 3001; do
        PID=$(lsof -Pi :$port -sTCP:LISTEN -t 2>/dev/null | head -1)
        if [ -n "$PID" ]; then
            kill $PID 2>/dev/null
            echo "✓ 已停止端口 $port 上的服务 (PID: $PID)"
        fi
    done
fi

echo "追番日程表已停止。"
