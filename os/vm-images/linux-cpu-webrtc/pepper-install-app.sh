#!/usr/bin/env bash
# PepperAi Cloud VM Dynamic App, Game & GitHub Repo Installer Runtime
# Reads env vars:
#   PEPPER_INSTALL_SOURCE  : github-repo | flatpak | apt | steam | prism-minecraft
#   PEPPER_INSTALL_REF     : repo URL / owner/repo | flatpak AppID | apt pkg | Steam AppID | ref
#   PEPPER_INSTALL_CMD_B64 : optional base64-encoded install recipe script
#   PEPPER_APPS_DIR        : persistent apps directory (default: /workspace/apps)
set -euo pipefail

APPS_DIR="${PEPPER_APPS_DIR:-/workspace/apps}"
SOURCE="${PEPPER_INSTALL_SOURCE:-}"
REF="${PEPPER_INSTALL_REF:-}"
CMD_B64="${PEPPER_INSTALL_CMD_B64:-}"

mkdir -p "$APPS_DIR"

if [ -z "$SOURCE" ] && [ -z "$CMD_B64" ]; then
  echo "[PepperInstall] No dynamic install requested (PEPPER_INSTALL_SOURCE unset); skipping."
  exit 0
fi

DETECTED_STACK="none"
TARGET_DIR="$APPS_DIR"
STATUS="ready"

write_status_json() {
  if command -v jq >/dev/null 2>&1; then
    jq -n \
      --arg source "$SOURCE" \
      --arg ref "$REF" \
      --arg stack "$DETECTED_STACK" \
      --arg dir "$TARGET_DIR" \
      --arg status "$STATUS" \
      --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      '{source:$source,ref:$ref,detectedStack:$stack,targetDir:$dir,status:$status,updatedAt:$ts}' \
      > "${APPS_DIR}/install-status.json"
  fi
}

install_github_repo() {
  local raw_ref="$1"
  local repo_url=""

  if [[ "$raw_ref" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    repo_url="https://github.com/${raw_ref}.git"
  elif [[ "$raw_ref" =~ ^https://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$ ]]; then
    repo_url="$raw_ref"
  else
    echo "[PepperInstall] ERROR: Unsafe or invalid GitHub repo ref: ${raw_ref}" >&2
    STATUS="rejected"
    write_status_json
    exit 1
  fi

  local slug
  slug="$(basename "${repo_url%.git}" | tr -cd 'A-Za-z0-9._-')"
  [ -n "$slug" ] || slug="repo-app"
  TARGET_DIR="${APPS_DIR}/${slug}"

  if [ -d "${TARGET_DIR}/.git" ]; then
    echo "[PepperInstall] Updating persisted GitHub repo at ${TARGET_DIR}..."
    git -C "$TARGET_DIR" pull --ff-only || true
  else
    echo "[PepperInstall] Cloning ${repo_url} -> ${TARGET_DIR}..."
    git clone --depth 1 "$repo_url" "$TARGET_DIR"
  fi

  if [ -f "${TARGET_DIR}/project.godot" ]; then
    DETECTED_STACK="godot"
    echo "[PepperInstall] Detected Godot project in ${TARGET_DIR}"
  elif [ -f "${TARGET_DIR}/Cargo.toml" ]; then
    DETECTED_STACK="rust"
    echo "[PepperInstall] Detected Rust project in ${TARGET_DIR}"
    if command -v cargo >/dev/null 2>&1; then
      cargo build --release --manifest-path "${TARGET_DIR}/Cargo.toml" || true
    fi
  elif [ -f "${TARGET_DIR}/package.json" ]; then
    DETECTED_STACK="node"
    echo "[PepperInstall] Detected Node.js project in ${TARGET_DIR}"
    if command -v npm >/dev/null 2>&1; then
      (cd "$TARGET_DIR" && (npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund)) || true
    fi
  elif [ -f "${TARGET_DIR}/pyproject.toml" ] || [ -f "${TARGET_DIR}/requirements.txt" ]; then
    DETECTED_STACK="python"
    echo "[PepperInstall] Detected Python project in ${TARGET_DIR}"
    if [ -f "${TARGET_DIR}/requirements.txt" ] && command -v pip3 >/dev/null 2>&1; then
      mkdir -p "${APPS_DIR}/.pydeps"
      pip3 install --no-cache-dir --target "${APPS_DIR}/.pydeps" -r "${TARGET_DIR}/requirements.txt" || true
    fi
  else
    DETECTED_STACK="generic"
    echo "[PepperInstall] Cloned generic repository in ${TARGET_DIR}"
  fi
}

install_flatpak_app() {
  local app_id="$1"
  if [[ ! "$app_id" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "[PepperInstall] ERROR: Invalid Flatpak app ID: ${app_id}" >&2
    STATUS="rejected"
    write_status_json
    exit 1
  fi
  DETECTED_STACK="flatpak"
  TARGET_DIR="${APPS_DIR}/flatpak"
  mkdir -p "$TARGET_DIR"
  export FLATPAK_USER_DIR="$TARGET_DIR"

  if command -v flatpak >/dev/null 2>&1; then
    echo "[PepperInstall] Installing Flatpak ${app_id} into ${FLATPAK_USER_DIR}..."
    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo || true
    flatpak install --user -y --noninteractive flathub "$app_id" || echo "[PepperInstall] Warning: flatpak install deferred (requires container userns/FUSE)"
  else
    echo "[PepperInstall] Warning: flatpak CLI not installed in this VM image"
  fi
}

install_apt_pkg() {
  local pkg_spec="$1"
  if [[ ! "$pkg_spec" =~ ^[a-z0-9][a-z0-9+._\ -]*$ ]]; then
    echo "[PepperInstall] ERROR: Invalid apt package spec: ${pkg_spec}" >&2
    STATUS="rejected"
    write_status_json
    exit 1
  fi
  DETECTED_STACK="apt"
  local -a pkgs=()
  read -r -a pkgs <<< "$pkg_spec"
  echo "[PepperInstall] Installing apt packages: ${pkgs[*]}..."
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${pkgs[@]}"
}

install_steam_app() {
  local app_id="${1:-steam-client}"
  if [ "$app_id" != "steam-client" ] && [[ ! "$app_id" =~ ^[0-9]+$ ]]; then
    echo "[PepperInstall] ERROR: Invalid Steam AppID: ${app_id}" >&2
    STATUS="rejected"
    write_status_json
    exit 1
  fi
  DETECTED_STACK="steam"
  TARGET_DIR="${APPS_DIR}/steam"
  mkdir -p "$TARGET_DIR"
  local launcher="${TARGET_DIR}/launch-steam-${app_id}.sh"
  cat <<EOF > "$launcher"
#!/usr/bin/env bash
set -euo pipefail
export STEAM_COMPAT_DATA_PATH="${TARGET_DIR}/compatdata"
mkdir -p "\$STEAM_COMPAT_DATA_PATH"
if [ "${app_id}" = "steam-client" ]; then
  command -v steam >/dev/null 2>&1 && exec steam -bigpicture || echo "[PepperInstall] Steam client ready (install steam package on GPU host)"
else
  command -v steam >/dev/null 2>&1 && exec steam "steam://rungameid/${app_id}" || echo "[PepperInstall] Steam AppID ${app_id} prepared in ${TARGET_DIR}"
fi
EOF
  chmod +x "$launcher"
  echo "[PepperInstall] Steam launcher ready at ${launcher}"
}

install_prism_minecraft() {
  DETECTED_STACK="prism-minecraft"
  TARGET_DIR="${APPS_DIR}/prism-minecraft"
  mkdir -p "$TARGET_DIR/instances"
  if command -v flatpak >/dev/null 2>&1; then
    export FLATPAK_USER_DIR="${APPS_DIR}/flatpak"
    mkdir -p "$FLATPAK_USER_DIR"
    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo || true
    flatpak install --user -y --noninteractive flathub org.prismlauncher.PrismLauncher || true
  fi
  cat <<EOF > "${TARGET_DIR}/launch-prism.sh"
#!/usr/bin/env bash
set -euo pipefail
export FLATPAK_USER_DIR="${APPS_DIR}/flatpak"
export PRISMLAUNCHER_DATA_DIR="${TARGET_DIR}"
if command -v flatpak >/dev/null 2>&1 && flatpak info --user org.prismlauncher.PrismLauncher >/dev/null 2>&1; then
  exec flatpak run --user org.prismlauncher.PrismLauncher --dir "${TARGET_DIR}"
elif command -v prismlauncher >/dev/null 2>&1; then
  exec prismlauncher --dir "${TARGET_DIR}"
else
  echo "[PepperInstall] Prism Minecraft directory ready at ${TARGET_DIR} (Java: \$(java -version 2>&1 | head -n1 || echo unavailable))"
fi
EOF
  chmod +x "${TARGET_DIR}/launch-prism.sh"
  echo "[PepperInstall] Prism Minecraft Launcher runtime prepared at ${TARGET_DIR}"
}

case "$SOURCE" in
  github-repo)
    install_github_repo "${REF:?PEPPER_INSTALL_REF required for github-repo}"
    ;;
  flatpak)
    install_flatpak_app "${REF:?PEPPER_INSTALL_REF required for flatpak}"
    ;;
  apt)
    install_apt_pkg "${REF:?PEPPER_INSTALL_REF required for apt}"
    ;;
  steam)
    install_steam_app "${REF:-steam-client}"
    ;;
  prism-minecraft)
    install_prism_minecraft
    ;;
  "")
    ;;
  *)
    echo "[PepperInstall] Warning: unrecognized PEPPER_INSTALL_SOURCE '${SOURCE}'; skipping source handler." >&2
    ;;
esac

if [ -n "$CMD_B64" ]; then
  RECIPE_SCRIPT="${APPS_DIR}/.install-recipe.sh"
  echo "[PepperInstall] Executing base64 install recipe -> ${RECIPE_SCRIPT}..."
  echo "$CMD_B64" | base64 -d > "$RECIPE_SCRIPT"
  chmod +x "$RECIPE_SCRIPT"
  bash "$RECIPE_SCRIPT"
fi

write_status_json
echo "[PepperInstall] READY: source=${SOURCE:-recipe} ref=${REF:-none} stack=${DETECTED_STACK} dir=${TARGET_DIR}"
