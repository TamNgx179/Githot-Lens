#!/usr/bin/env bash
# Forced command for the CI deploy key (owner: Phát). Installed OUTSIDE the deployed code tree, e.g.
#   install -m 700 deploy/ci-deploy.sh /srv/githot-lens/bin/ci-deploy
# and bound in ~/.ssh/authorized_keys as:
#   command="/srv/githot-lens/bin/ci-deploy",restrict ssh-ed25519 AAAA... githot-lens-ci
# The key can only run the verbs below: no shell, no forwarding, no arbitrary image or path.
#   repo <40-hex sha>         stdin: `git archive <sha>` tarball; replaces the code tree atomically
#   login <github-actor>      stdin: registry token; docker login ghcr.io
#   deploy <image>            ghcr.io/<owner>/githot-lens-backend:<40-hex sha>, via scripts/deploy/deploy.mjs
#   logout                    docker logout ghcr.io
#   rollback [<image>]        back to the release before the active one, or to a catalog image of this repo
#   releases                  prints the release catalog (image references only)
#   apk-current               prints the deployed commit and the APK the download link serves
#   apk <version>-code<n>:<sha256>   stdin: signed APK; checks the hash, then switches the download link
set -euo pipefail
umask 077

ROOT=${LENS_ROOT:-/srv/githot-lens}
REPO=$ROOT/app/repo
SECRETS=$ROOT/secrets
OWNER=${LENS_IMAGE_OWNER:-tamngx179}
# Public folder served as /download; must be writable by this user.
DOWNLOAD=${LENS_DOWNLOAD_DIR:-/srv/githot-lens-download}
APK_NAME='^Githot-Lens-[0-9]+\.[0-9]+\.[0-9]+-code([1-9][0-9]{0,8})\.apk$'
APK_MAX_BYTES=${LENS_APK_MAX_BYTES:-300000000}
APK_KEEP=3
export DOCKER_HOST=${DOCKER_HOST:-unix:///run/user/$(id -u)/docker.sock}

read -r -a argv <<< "${SSH_ORIGINAL_COMMAND:-}"
verb=${argv[0]:-}
arg=${argv[1]:-}
[ "${#argv[@]}" -le 2 ] || { echo "ci-deploy: too many arguments" >&2; exit 64; }

case "$verb" in
  repo)
    [[ "$arg" =~ ^[0-9a-f]{40}$ ]] || { echo "ci-deploy: sha must be 40 hex" >&2; exit 64; }
    staging=$ROOT/app/repo.incoming
    rm -rf "$staging" && mkdir -p "$staging"
    # Bounded input; tar refuses absolute paths and .. by default.
    # tar may stop at its end marker before head finishes writing padded archives.
    # Drain the remaining bounded stream after successful extraction to avoid SIGPIPE
    # under pipefail; extraction errors still terminate the group via set -e.
    head -c 200000000 | { tar -x -C "$staging"; cat > /dev/null; }
    [ -f "$staging/scripts/deploy/deploy.mjs" ] || { rm -rf "$staging"; echo "ci-deploy: archive missing deploy script" >&2; exit 65; }
    printf '%s\n' "$arg" > "$staging/.lens-commit"
    rm -rf "$REPO.previous"
    [ -d "$REPO" ] && mv "$REPO" "$REPO.previous"
    mv "$staging" "$REPO"
    echo "ci-deploy: code tree at $arg"
    ;;
  login)
    [[ "$arg" =~ ^[A-Za-z0-9-]{1,39}(\[bot\])?$ ]] || { echo "ci-deploy: invalid actor" >&2; exit 64; }
    docker login ghcr.io -u "$arg" --password-stdin >/dev/null
    echo "ci-deploy: registry login ok"
    ;;
  deploy)
    [[ "$arg" =~ ^ghcr\.io/${OWNER}/githot-lens-backend:[0-9a-f]{40}$ ]] || { echo "ci-deploy: image not allowed" >&2; exit 64; }
    sha=${arg##*:}
    [ "$(cat "$REPO/.lens-commit" 2>/dev/null)" = "$sha" ] || { echo "ci-deploy: code tree is not at $sha; run repo first" >&2; exit 65; }
    cd "$REPO"
    exec node scripts/deploy/deploy.mjs --image "$arg" --env "$SECRETS/backend.docker.env" --compose-env "$SECRETS/compose.env"
    ;;
  rollback)
    [ -z "$arg" ] || [[ "$arg" =~ ^ghcr\.io/${OWNER}/githot-lens-backend:[0-9a-f]{40}$ ]] || { echo "ci-deploy: image not allowed" >&2; exit 64; }
    [ -f "$REPO/scripts/deploy/deploy.mjs" ] || { echo "ci-deploy: no code tree; run repo first" >&2; exit 65; }
    cd "$REPO"
    # deploy.mjs only accepts a target that is in the catalog of releases that already ran on this host.
    exec node scripts/deploy/deploy.mjs --rollback ${arg:+--to "$arg"} --env "$SECRETS/backend.docker.env" --compose-env "$SECRETS/compose.env"
    ;;
  releases)
    [ -z "$arg" ] || { echo "ci-deploy: releases takes no argument" >&2; exit 64; }
    [ -f "$REPO/scripts/deploy/deploy.mjs" ] || { echo "ci-deploy: no code tree; run repo first" >&2; exit 65; }
    cd "$REPO"
    exec node scripts/deploy/deploy.mjs --releases --compose-env "$SECRETS/compose.env"
    ;;
  apk-current)
    [ -z "$arg" ] || { echo "ci-deploy: apk-current takes no argument" >&2; exit 64; }
    echo "commit=$(cat "$REPO/.lens-commit" 2>/dev/null || true)"
    echo "apk=$(readlink "$DOWNLOAD/latest.apk" 2>/dev/null || true)"
    ;;
  apk)
    [[ "$arg" =~ ^([0-9]+\.[0-9]+\.[0-9]+-code([1-9][0-9]{0,8})):([0-9a-f]{64})$ ]] || { echo "ci-deploy: expected <version>-code<n>:<sha256>" >&2; exit 64; }
    file=Githot-Lens-${BASH_REMATCH[1]}.apk code=${BASH_REMATCH[2]} sum=${BASH_REMATCH[3]}
    [ -w "$DOWNLOAD" ] || { echo "ci-deploy: $DOWNLOAD is not writable" >&2; exit 73; }
    current=$(readlink "$DOWNLOAD/latest.apk" 2>/dev/null || true)
    if [[ "$current" =~ $APK_NAME ]] && [ "$code" -le "${BASH_REMATCH[1]}" ]; then
      # Android refuses downgrades, and one versionCode must always mean one file.
      if [ "$file" = "$current" ] && echo "$sum  $DOWNLOAD/$file" | sha256sum -c --status -; then echo "ci-deploy: $file is already published"; exit 0; fi
      echo "ci-deploy: versionCode $code is not newer than $current" >&2; exit 65
    fi
    incoming=$DOWNLOAD/.incoming.apk
    trap 'rm -f "$incoming" "$DOWNLOAD/.latest.new"' EXIT
    head -c "$((APK_MAX_BYTES + 1))" > "$incoming"
    [ "$(stat -c %s "$incoming")" -le "$APK_MAX_BYTES" ] || { echo "ci-deploy: APK is too large" >&2; exit 65; }
    echo "$sum  $incoming" | sha256sum -c --status - || { echo "ci-deploy: APK hash does not match" >&2; exit 65; }
    # After a manual rollback the file may still be here: point back to it, never replace it.
    if [ -e "$DOWNLOAD/$file" ] && ! echo "$sum  $DOWNLOAD/$file" | sha256sum -c --status -; then
      echo "ci-deploy: a different $file was already published; raise versionCode" >&2; exit 65
    fi
    chmod 644 "$incoming"
    mv -f "$incoming" "$DOWNLOAD/$file"
    # Replaced in one step: a download never sees a missing or half-written file.
    ln -sfn "$file" "$DOWNLOAD/.latest.new"
    mv -Tf "$DOWNLOAD/.latest.new" "$DOWNLOAD/latest.apk"
    echo "ci-deploy: download link now serves $file"
    # Older files stay for going back by hand; unrelated files are never touched.
    for old in "$DOWNLOAD"/Githot-Lens-*.apk; do
      if [[ "${old##*/}" =~ $APK_NAME ]]; then echo "${BASH_REMATCH[1]} $old"; fi
    done | sort -rn | tail -n "+$((APK_KEEP + 1))" | cut -d' ' -f2- | while IFS= read -r old; do rm -f -- "$old"; done
    ;;
  logout)
    docker logout ghcr.io >/dev/null 2>&1 || true
    echo "ci-deploy: registry logout"
    ;;
  *)
    echo "ci-deploy: verbs are repo|login|deploy|logout|rollback|releases|apk-current|apk" >&2
    exit 64
    ;;
esac
