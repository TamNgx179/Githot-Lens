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
set -euo pipefail
umask 077

ROOT=${LENS_ROOT:-/srv/githot-lens}
REPO=$ROOT/app/repo
SECRETS=$ROOT/secrets
OWNER=${LENS_IMAGE_OWNER:-tamngx179}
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
  logout)
    docker logout ghcr.io >/dev/null 2>&1 || true
    echo "ci-deploy: registry logout"
    ;;
  *)
    echo "ci-deploy: verbs are repo|login|deploy|logout|rollback|releases" >&2
    exit 64
    ;;
esac
