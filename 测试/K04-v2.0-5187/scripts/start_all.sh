#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
python -m uvicorn backend.app:app --host 0.0.0.0 --port 5174 &
cd "$ROOT/frontend" && npm run dev
