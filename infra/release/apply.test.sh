#!/usr/bin/env bash
set -euo pipefail

src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
work=$(mktemp -d)
trap 'case "$work" in /tmp/tmp.*) rm -r -- "$work";; esac' EXIT
mkdir "$work/bin" "$work/state"
touch "$work/runtime.env" "$work/compose.yml"
export CAMBA_RELEASE_DIR="$work/state" CAMBA_RUNTIME_ENV_FILE="$work/runtime.env" CAMBA_COMPOSE_FILE="$work/compose.yml"
export CAMBA_COMPOSE_PROJECT=camba-prod
export DOCKER_LOG="$work/docker.log" PATH="$work/bin:$PATH"
export EXPECTED_PRIVATE_API_COMPOSE="$src/compose.private-ssr-api.yml"
unset FAIL_NEXT_UP HOLD_STORE_UP FAIL_PRIVATE_API
unset CAMBA_EDGE_COMPOSE_FILE CAMBA_EDGE_ALIAS_PREFIX

cat >"$work/bin/docker" <<'FAKE'
#!/usr/bin/env bash
set -euo pipefail
test "$1" = compose
shift
files=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file) version_file=$2; shift 2;;
    --project-name) project_arg=$2; shift 2;;
    -f) files+=("$2"); shift 2;;
    *) break;;
  esac
done
test "$project_arg" = "${EXPECTED_DOCKER_PROJECT:-camba-prod}"
test "$CAMBA_COMPOSE_PROJECT" = "$project_arg"
test "${files[0]}" = "$CAMBA_COMPOSE_FILE"
if [[ -n ${CAMBA_EDGE_COMPOSE_FILE:-} ]]; then
  test "${files[1]}" = "$CAMBA_EDGE_COMPOSE_FILE"
  test "$CAMBA_EDGE_ALIAS_PREFIX" = camba-prod-edge
fi
profile=legacy
file_count=1
if [[ -n ${CAMBA_EDGE_COMPOSE_FILE:-} ]]; then
  ((file_count+=1))
fi
if grep -qxF 'CAMBA_PRIVATE_SSR_API=1' "$version_file"; then
  test "${files[$file_count]}" = "$EXPECTED_PRIVATE_API_COMPOSE"
  ((file_count+=1))
  profile=private
fi
test "${#files[@]}" -eq "$file_count"
printf '%s | %s | %s\n' "$*" "$(grep '^CAMBA_.*_IMAGE=' "$version_file" | tr '\n' ' ')" "$profile" >> "$DOCKER_LOG"
if [[ $1 = exec && ${FAIL_PRIVATE_API:-} == true ]]; then
  exit 1
fi
if [[ $1 = up && -n ${FAIL_NEXT_UP:-} && ! -e $FAIL_NEXT_UP ]]; then
  touch "$FAIL_NEXT_UP"
  exit 1
fi
if [[ $1 = up && ${!#} = store && -n ${HOLD_STORE_UP:-} ]]; then
  touch "$HOLD_STORE_UP.ready"
  for _ in {1..200}; do
    [[ -e $HOLD_STORE_UP.release ]] && exit 0
    sleep .025
  done
  exit 1
fi
FAKE
chmod u+x "$work/bin/docker"

ref() {
  printf 'ghcr.io/example/camba-%s@sha256:%064x' "$1" "$2"
}
api=$(ref api 11)
store=$(ref store 11)
admin=$(ref admin 11)
store2=$(ref store 12)
api2=$(ref api 13)
apply() { bash "$src/apply.sh" "$@"; }

if (unset CAMBA_COMPOSE_PROJECT; apply 11 "api=$api" "store=$store" "admin=$admin") >"$work/no-project" 2>&1; then exit 1; fi
grep -q 'Set the approved Compose project explicitly' "$work/no-project"
test ! -e "$DOCKER_LOG"

# Keep the previous release entry point working while its legacy Compose file stays installed.
mkdir "$work/legacy-state"
printf 'name: camba-v2\n' >"$work/legacy-compose.yml"
(
  unset CAMBA_COMPOSE_PROJECT
  export CAMBA_COMPOSE_FILE="$work/legacy-compose.yml" CAMBA_RELEASE_DIR="$work/legacy-state"
  export DOCKER_LOG="$work/legacy-docker.log" EXPECTED_DOCKER_PROJECT=camba-v2
  apply 11 "api=$api" "store=$store" "admin=$admin"
)
grep -q '^up ' "$work/legacy-docker.log"

touch "$work/edge.yml"
export CAMBA_EDGE_COMPOSE_FILE="$work/edge.yml" CAMBA_EDGE_ALIAS_PREFIX=camba-prod-edge
apply 11 "api=$api" "store=$store" "admin=$admin"
grep -q '^pull api api-fpm worker scheduler store admin |' "$DOCKER_LOG"
grep -q '^--profile release run --rm --no-deps migrate |' "$DOCKER_LOG"
grep -q '^up -d --no-deps --wait --wait-timeout 120 api api-fpm worker scheduler store admin |' "$DOCKER_LOG"
grep -qx "CAMBA_API_IMAGE=$api" "$CAMBA_RELEASE_DIR/current.env"

feed_count=$(wc -l < "$DOCKER_LOG")
apply 10 "api=$api"
test "$feed_count" -eq "$(wc -l < "$DOCKER_LOG")"

> "$DOCKER_LOG"
apply 12 "api=$api" "store=$store2" "admin=$admin"
grep -q '^pull store |' "$DOCKER_LOG"
grep -q '^up -d --no-deps --wait --wait-timeout 120 store |' "$DOCKER_LOG"
! grep -qE '^(--profile release|pull api|up .*admin) ' "$DOCKER_LOG"
grep -qx "CAMBA_API_IMAGE=$api" "$CAMBA_RELEASE_DIR/current.env"
grep -qx "CAMBA_STORE_IMAGE=$store" "$CAMBA_RELEASE_DIR/previous.env"
grep -qx 'CAMBA_API_SEQUENCE=12' "$CAMBA_RELEASE_DIR/current.env"
grep -qx 'CAMBA_ADMIN_SEQUENCE=12' "$CAMBA_RELEASE_DIR/current.env"

> "$DOCKER_LOG"
export FAIL_NEXT_UP="$work/fail-once"
if apply 13 "api=$api2"; then exit 1; fi
test "$(grep -c '^up .* api api-fpm worker scheduler |' "$DOCKER_LOG")" -eq 2
grep '^up ' "$DOCKER_LOG" | tail -n 1 | grep -Fq "CAMBA_API_IMAGE=$api "
grep -qx "CAMBA_API_IMAGE=$api" "$CAMBA_RELEASE_DIR/current.env"

feed_count=$(wc -l < "$DOCKER_LOG")
if apply 14 'api=ghcr.io/example/camba-api:latest'; then exit 1; fi
test "$feed_count" -eq "$(wc -l < "$DOCKER_LOG")"

unset FAIL_NEXT_UP
export HOLD_STORE_UP="$work/hold"
store3=$(ref store 14)
admin2=$(ref admin 15)
apply 14 "store=$store3" &
first=$!
for _ in {1..200}; do
  [[ -f $HOLD_STORE_UP.ready ]] && break
  sleep .025
done
test -f "$HOLD_STORE_UP.ready"
apply 15 "admin=$admin2" &
second=$!
sleep .2
if grep -q '^pull admin |' "$DOCKER_LOG"; then
  touch "$HOLD_STORE_UP.release"
  wait "$first" "$second" || true
  exit 1
fi
touch "$HOLD_STORE_UP.release"
wait "$first" "$second"
grep -qx "CAMBA_STORE_IMAGE=$store3" "$CAMBA_RELEASE_DIR/current.env"
grep -qx "CAMBA_ADMIN_IMAGE=$admin2" "$CAMBA_RELEASE_DIR/current.env"

feed_count=$(wc -l < "$DOCKER_LOG")
cp "$CAMBA_RELEASE_DIR/previous.env" "$work/previous-copy.env"
apply 16 "api=$api" "store=$store3" "admin=$admin2"
apply 15 "api=$api2" "store=$store2" "admin=$admin"
test "$feed_count" -eq "$(wc -l < "$DOCKER_LOG")"
cmp "$CAMBA_RELEASE_DIR/previous.env" "$work/previous-copy.env"
test "$(grep -c '_SEQUENCE=16$' "$CAMBA_RELEASE_DIR/current.env")" -eq 3
# Upgrade the installed network configuration while reusing all three active digests.
mkdir "$work/config-state"
grep -v '^CAMBA_PRIVATE_SSR_API=' "$CAMBA_RELEASE_DIR/current.env" > "$work/config-state/current.env"
cp "$work/config-state/current.env" "$work/legacy-manifest.env"
(
  export CAMBA_RELEASE_DIR="$work/config-state" DOCKER_LOG="$work/config-docker.log"
  if FAIL_PRIVATE_API=true apply 17 "api=$api" "store=$store3" "admin=$admin2"; then exit 1; fi
  grep -q '^up .* api store | .* | private$' "$DOCKER_LOG"
  grep -q '^exec -T store node ' "$DOCKER_LOG"
  grep '^up ' "$DOCKER_LOG" | tail -n 1 | grep -q '^up .* api store | .* | legacy$'
  cmp "$work/legacy-manifest.env" "$CAMBA_RELEASE_DIR/current.env"

  > "$DOCKER_LOG"
  apply 17 "api=$api" "store=$store3" "admin=$admin2"
  test "$(grep -c '^up ' "$DOCKER_LOG")" -eq 1
  grep -q '^up .* api store | .* | private$' "$DOCKER_LOG"
  ! grep -qE '^(pull |--profile release)' "$DOCKER_LOG"
  grep -qx 'CAMBA_PRIVATE_SSR_API=1' "$CAMBA_RELEASE_DIR/current.env"
  cmp "$work/legacy-manifest.env" "$CAMBA_RELEASE_DIR/previous.env"

  > "$DOCKER_LOG"
  apply 18 "api=$api" "store=$store3" "admin=$admin2"
  test ! -s "$DOCKER_LOG"
  grep -qx 'CAMBA_PRIVATE_SSR_API=1' "$CAMBA_RELEASE_DIR/current.env"
)
printf 'selective release, concurrent lock, stale skip, rollback, private SSR network, and input validation passed\n'
