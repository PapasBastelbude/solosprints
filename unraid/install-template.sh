#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

IMAGE_TAG="${SOLO_SPRINTS_IMAGE:-solo-sprints:latest}"
APPDATA_DIR="${SOLO_SPRINTS_APPDATA_DIR:-/mnt/user/appdata/solo-sprints}"
TEMPLATE_DST_DIR="${UNRAID_TEMPLATE_DIR:-/boot/config/plugins/dockerMan/templates-user}"
TEMPLATE_NAME="my-solo-sprints.xml"
ICON_NAME="solo-sprints-icon.png"
TEMPLATE_SRC="${SCRIPT_DIR}/${TEMPLATE_NAME}"
ICON_SRC="${SCRIPT_DIR}/${ICON_NAME}"
TEMPLATE_DST="${TEMPLATE_DST_DIR}/${TEMPLATE_NAME}"
SKIP_DOCKER_BUILD="${SKIP_DOCKER_BUILD:-0}"

echo "=== Solo Sprints · Unraid Installer ==="

if [[ ! -f "${ROOT_DIR}/Dockerfile" || ! -f "${TEMPLATE_SRC}" || ! -f "${ICON_SRC}" ]]; then
  echo "Error: Dockerfile, unraid/${TEMPLATE_NAME}, or unraid/${ICON_NAME} not found!" >&2
  echo "Please extract the ZIP so that Dockerfile and the unraid folder sit side by side (e.g., in /mnt/user/appdata/solo-sprints-src)." >&2
  exit 1
fi

if [[ "${SKIP_DOCKER_BUILD}" != "1" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: 'docker' was not found. Please run this script in the Unraid terminal." >&2
    exit 1
  fi
  echo "[1/3] Building Docker image '${IMAGE_TAG}' from ${ROOT_DIR} …"
  docker build -t "${IMAGE_TAG}" "${ROOT_DIR}"
else
  echo "[1/3] Skipping Docker build (SKIP_DOCKER_BUILD=1)."
fi

echo "[2/3] Creating data directory (existing database will be preserved) & copying app icon: ${APPDATA_DIR}"
mkdir -p "${APPDATA_DIR}"
cp -f "${ICON_SRC}" "${APPDATA_DIR}/${ICON_NAME}"
chmod 644 "${APPDATA_DIR}/${ICON_NAME}" 2>/dev/null || true

echo "[3/3] Installing Unraid template to ${TEMPLATE_DST}"
mkdir -p "${TEMPLATE_DST_DIR}"
cp -f "${TEMPLATE_SRC}" "${TEMPLATE_DST}"
chmod 644 "${TEMPLATE_DST}" 2>/dev/null || true

# Seed Unraid dockerMan icon cache directories if present so the Docker WebUI renders the icon immediately
if [[ -n "${UNRAID_ICON_CACHE_DIRS:-}" ]]; then
  IFS=':' read -r -a ICON_CACHE_DIRS <<< "${UNRAID_ICON_CACHE_DIRS}"
else
  ICON_CACHE_DIRS=(
    "/var/lib/docker/unraid/images"
    "/boot/config/plugins/dockerMan/images"
    "/usr/local/emhttp/state/plugins/dynamix.docker.manager/images"
    "/var/local/emhttp/plugins/dynamix.docker.manager/images"
  )
fi

for cache_dir in "${ICON_CACHE_DIRS[@]}"; do
  if [[ -n "${cache_dir}" && -d "${cache_dir}" ]]; then
    cp -f "${ICON_SRC}" "${cache_dir}/${ICON_NAME}"
    chmod 644 "${cache_dir}/${ICON_NAME}" 2>/dev/null || true
  fi
done

echo ""
echo "Done! Image '${IMAGE_TAG}', app icon (${APPDATA_DIR}/${ICON_NAME}), and Unraid template are ready."
if [[ "${SKIP_DOCKER_BUILD}" != "1" ]] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "solo-sprints"; then
  echo "Note (Update): An existing 'solo-sprints' container was detected."
  echo "In Unraid, open Docker → solo-sprints → Edit → Apply (or click 'Force update') to apply the new image. Your data in ${APPDATA_DIR} will be preserved."
else
  echo "Next steps in the Unraid WebUI:"
  echo "  1. Open Docker → Add Container → User templates → solo-sprints."
  echo "  2. Verify port (8080) and appdata path (${APPDATA_DIR}), and optionally set a Gemini API Key or App Password."
  echo "  3. Click Apply, then open http://<UNRAID-IP>:8080 (or via Tailscale)."
fi
