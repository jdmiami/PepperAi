#!/usr/bin/env bash
# Launches PepperAi Control Plane (port 4321) + Console OS UI (port 5173) together.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[PepperAi] Starting Control Plane on http://localhost:4321 and Console UI on http://localhost:5173..."
pnpm --filter @pepperai/control-plane dev &
API_PID=$!
pnpm --filter @pepperai/console-ui dev &
UI_PID=$!

trap 'kill "$API_PID" "$UI_PID" 2>/dev/null || true' EXIT INT TERM
wait
