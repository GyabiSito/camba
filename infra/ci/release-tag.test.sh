#!/usr/bin/env bash
set -euo pipefail

src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
work=$(mktemp -d)
trap 'case "$work" in /tmp/tmp.*) rm -r -- "$work";; esac' EXIT
git init --quiet --bare "$work/origin.git"
git init --quiet --initial-branch=main "$work/checkout"
cd "$work/checkout"
git config user.name 'Release fixture'
git config user.email 'fixture@example.test'
git remote add origin "$work/origin.git"
mkdir -p infra/ci api web/projects/{store,admin}
cp "$src/changes.sh" infra/ci/
touch api/index.php web/projects/store/index.html web/projects/admin/index.html

export GITHUB_REPOSITORY=Example/Camba GITHUB_RUN_NUMBER=12
export API_IMAGE="ghcr.io/example/camba-api@sha256:$(printf '%064x' 1)"
export STORE_IMAGE="ghcr.io/example/camba-store@sha256:$(printf '%064x' 2)"
export ADMIN_IMAGE="ghcr.io/example/camba-admin@sha256:$(printf '%064x' 3)"
release() { bash "$src/release-tag.sh" "$@"; }
commit() {
  git add --all
  git commit --quiet -m "$1"
  GITHUB_SHA=$(git rev-parse HEAD)
  export GITHUB_SHA
}

commit first
first=$GITHUB_SHA
test "$(release plan | grep -c '_needed=true$')" -eq 3
release record > "$work/recorded"
grep -qx 'version=v2.0.12' "$work/recorded"
grep -qx "api=$API_IMAGE" "$work/recorded"
grep -qx "store=$STORE_IMAGE" "$work/recorded"
grep -qx "admin=$ADMIN_IMAGE" "$work/recorded"
test "$(git --git-dir="$work/origin.git" rev-parse 'refs/tags/v2.0.12^{commit}')" = "$first"
tag_object=$(git rev-parse refs/tags/v2.0.12)
test "$(release plan | grep -c '_needed=false$')" -eq 3
release record | cmp "$work/recorded" -
test "$(git rev-parse refs/tags/v2.0.12)" = "$tag_object"
if (export API_IMAGE="ghcr.io/example/camba-api@sha256:$(printf '%064x' 9)"; release record); then exit 1; fi
if (export ADMIN_IMAGE='ghcr.io/example/camba-admin:latest'; release record); then exit 1; fi

printf 'unreleased change\n' > web/projects/store/index.html
commit storefront
printf 'unreleased follow-up\n' > README.md
commit docs
if release plan; then exit 1; fi
GITHUB_RUN_NUMBER=14
release plan > "$work/second-plan"
grep -qx 'api_needed=false' "$work/second-plan"
grep -qx "api=$API_IMAGE" "$work/second-plan"
grep -qx 'store_needed=true' "$work/second-plan"
grep -qx "admin=$ADMIN_IMAGE" "$work/second-plan"
STORE_IMAGE="ghcr.io/example/camba-store@sha256:$(printf '%064x' 4)"
release record > "$work/recorded"
grep -qx 'version=v2.0.14' "$work/recorded"
grep -qx "store=$STORE_IMAGE" "$work/recorded"
GITHUB_RUN_NUMBER=13
if release plan; then exit 1; fi

printf 'documentation only\n' >> README.md
commit docs-release
GITHUB_RUN_NUMBER=15
test "$(release plan | grep -c '_needed=false$')" -eq 3
release record > "$work/recorded"
grep -qx 'version=v2.0.15' "$work/recorded"
test "$(git --git-dir="$work/origin.git" rev-parse 'refs/tags/v2.0.15^{commit}')" = "$GITHUB_SHA"
printf 'release tags, complete image manifests, selective builds and retries passed\n'
