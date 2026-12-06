#!/bin/bash
# ============================================================
#  QQ 陪聊 · 配置控制台 启动/停止脚本
#  用法: bash panelctl.sh start | stop | restart | status
# ============================================================
PANEL_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PANEL_PORT:-8788}"
PIDFILE="$PANEL_DIR/panel.pid"
LOGFILE="$PANEL_DIR/panel.log"

is_running() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

do_start() {
  if is_running; then echo "已在运行 (PID $(cat "$PIDFILE"))"; return 0; fi
  cd "$PANEL_DIR"
  setsid nohup node server.js > "$LOGFILE" 2>&1 < /dev/null &
  echo $! > "$PIDFILE"
  disown 2>/dev/null || true
  sleep 2
  if is_running; then
    echo "启动成功 (PID $(cat "$PIDFILE"))  http://0.0.0.0:$PORT"
  else
    echo "启动失败，日志："; tail -5 "$LOGFILE"; return 1
  fi
}

do_stop() {
  if is_running; then
    PID="$(cat "$PIDFILE")"
    # 只杀自己的 PID —— 绝不用 pkill -f，避免误杀整个 proot 会话
    kill "$PID" 2>/dev/null
    sleep 1
    kill -9 "$PID" 2>/dev/null
    rm -f "$PIDFILE"
    echo "已停止 (PID $PID)"
  else
    rm -f "$PIDFILE"
    echo "未在运行"
  fi
}

do_status() {
  if is_running; then
    echo "运行中 (PID $(cat "$PIDFILE"))"
    echo "地址: http://<手机IP>:$PORT"
  else
    echo "未运行"
  fi
  echo ""
  echo "最近日志:"
  tail -5 "$LOGFILE" 2>/dev/null
}

case "${1:-}" in
  start) do_start ;;
  stop) do_stop ;;
  restart) do_stop; sleep 1; do_start ;;
  status) do_status ;;
  *) echo "用法: bash panelctl.sh {start|stop|restart|status}" ;;
esac