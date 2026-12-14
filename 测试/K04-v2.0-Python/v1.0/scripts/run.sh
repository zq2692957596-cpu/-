#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python -m streamlit run src/app.py --server.port 8501
