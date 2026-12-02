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

echo "=== Solo Sprints · Unraid-Installer ==="

if [[ ! -f "${ROOT_DIR}/Dockerfile" || ! -f "${TEMPLATE_SRC}" || ! -f "${ICON_SRC}" ]]; then
  echo "Fehler: Dockerfile, unraid/${TEMPLATE_NAME} oder unraid/${ICON_NAME} nicht gefunden!" >&2
  echo "Bitte das ZIP so entpacken, dass Dockerfile und der Ordner unraid direkt nebeneinander liegen (z. B. in /mnt/user/appdata/solo-sprints-src)." >&2
  exit 1
fi

if [[ "${SKIP_DOCKER_BUILD}" != "1" ]]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "Fehler: 'docker' wurde nicht gefunden. Bitte im Unraid-Terminal ausführen." >&2
    exit 1
  fi
  echo "[1/3] Baue Docker-Image '${IMAGE_TAG}' aus ${ROOT_DIR} …"
  docker build -t "${IMAGE_TAG}" "${ROOT_DIR}"
else
  echo "[1/3] Docker-Build übersprungen (SKIP_DOCKER_BUILD=1)."
fi

echo "[2/3] Lege Datenordner an (bestehende Datenbank bleibt erhalten) & kopiere App-Icon: ${APPDATA_DIR}"
mkdir -p "${APPDATA_DIR}"
cp -f "${ICON_SRC}" "${APPDATA_DIR}/${ICON_NAME}"
chmod 644 "${APPDATA_DIR}/${ICON_NAME}" 2>/dev/null || true

echo "[3/3] Installiere Unraid-Template nach ${TEMPLATE_DST}"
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
echo "Fertig! Image '${IMAGE_TAG}', App-Icon (${APPDATA_DIR}/${ICON_NAME}) und Unraid-Vorlage sind eingerichtet."
if [[ "${SKIP_DOCKER_BUILD}" != "1" ]] && docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fxq "solo-sprints"; then
  echo "Hinweis (Update): Ein bestehender Container 'solo-sprints' wurde erkannt."
  echo "Öffne in Unraid Docker → solo-sprints → Edit → Apply (oder klicke auf 'Force update'), um das neue Image zu übernehmen. Deine Daten in ${APPDATA_DIR} bleiben erhalten."
else
  echo "Nächste Schritte in der Unraid-WebUI:"
  echo "  1. Öffne Docker → Add Container → User templates → solo-sprints."
  echo "  2. Prüfe Port (8080) und Appdata-Pfad (${APPDATA_DIR}) und ergänze optional Gemini API Key oder App-Passwort."
  echo "  3. Klicke auf Apply und öffne anschließend http://<UNRAID-IP>:8080 (oder über Tailscale)."
fi
