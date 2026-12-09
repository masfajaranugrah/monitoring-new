#!/usr/bin/env bash
set -euo pipefail

# =============================================================
# deploy.sh — Install, build, dan jalankan via PM2
# Jalankan dari root project: bash deploy.sh
# =============================================================

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

echo ""
echo "============================================="
echo "  NEXORA DEPLOY SCRIPT"
echo "============================================="
echo "Root  : $ROOT_DIR"
echo "Backend: $BACKEND_DIR"
echo ""

# ----- Cek dependency wajib -----
for cmd in node npm go pm2; do
  if ! command -v "$cmd" &>/dev/null; then
    echo "[ERROR] '$cmd' tidak ditemukan. Install dulu sebelum deploy."
    exit 1
  fi
done

echo "[INFO] Node  : $(node -v)"
echo "[INFO] npm   : $(npm -v)"
echo "[INFO] Go    : $(go version)"
echo "[INFO] PM2   : $(pm2 -v)"
echo ""

# ----- 1. Install frontend dependencies -----
echo "[STEP 1/4] npm install (frontend)..."
cd "$ROOT_DIR"
npm install --prefer-offline

# ----- 2. Build frontend (Next.js) -----
echo ""
echo "[STEP 2/4] next build (frontend)..."
npm run build

# ----- 3. Build backend (Go) -----
echo ""
echo "[STEP 3/4] go build (backend)..."
cd "$BACKEND_DIR"
# GOWORK=off mencegah Go naik ke parent directory yang punya .git
GOWORK=off go build -o server ./cmd/server
echo "[INFO] Binary backend siap: $BACKEND_DIR/server"

# ----- 4. Start/Restart via PM2 -----
echo ""
echo "[STEP 4/4] PM2 start/restart..."
cd "$ROOT_DIR"

# Kalau sudah jalan, reload; kalau belum, start
if pm2 list | grep -q "nexora-"; then
  pm2 reload ecosystem.config.cjs --update-env
  echo "[INFO] PM2 apps di-reload."
else
  pm2 start ecosystem.config.cjs
  echo "[INFO] PM2 apps dimulai."
fi

# Simpan config PM2 supaya survive reboot
pm2 save

echo ""
echo "============================================="
echo "  DEPLOY SELESAI"
echo "============================================="
pm2 list
echo ""
echo "Tips:"
echo "  pm2 logs nexora-frontend   -- lihat log frontend"
echo "  pm2 logs nexora-backend    -- lihat log backend"
echo "  pm2 stop all               -- stop semua"
