#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() { printf 'camba release: %s\n' "$*" >&2; exit 1; }
valid_sequence() { [[ $1 =~ ^[1-9][0-9]{0,11}$ ]]; }
valid_image() { [[ $1 =~ ^[a-z0-9.-]+(:[0-9]{1,5})?(/[a-z0-9._-]+)+@sha256:[0-9a-f]{64}$ ]]; }

sequence=${1:-}
valid_sequence "$sequence" || fail 'a positive CI release sequence is required'
shift
(( $# > 0 )) || fail 'at least one component=digest is required'

state_dir=${CAMBA_RELEASE_DIR:?Set CAMBA_RELEASE_DIR to a protected, persistent directory}
env_file=${CAMBA_RUNTIME_ENV_FILE:?Set CAMBA_RUNTIME_ENV_FILE to protected runtime configuration}
compose_file=${CAMBA_COMPOSE_FILE:?Set CAMBA_COMPOSE_FILE to the installed Compose file}
[[ $state_dir = /* && $env_file = /* && $compose_file = /* ]] || fail 'release and configuration paths must be absolute'
[[ -d $state_dir && -f $env_file && -r $compose_file ]] || fail 'release state, runtime configuration, or Compose file unavailable'
project=${CAMBA_COMPOSE_PROJECT:-}
if [[ -z $project ]]; then
  # Compat: preserve the documented default only for the installed pre-cutover file.
  grep -qx 'name: camba-v2' "$compose_file" || fail 'Set the approved Compose project explicitly; camba may belong to the legacy installation'
  project=camba-v2
fi
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'invalid Compose project name'
compose_files=(-f "$compose_file")
if [[ -n ${CAMBA_EDGE_COMPOSE_FILE:-} ]]; then
  [[ $CAMBA_EDGE_COMPOSE_FILE = /* && -r $CAMBA_EDGE_COMPOSE_FILE ]] || fail 'edge Compose file unavailable'
  compose_files+=(-f "$CAMBA_EDGE_COMPOSE_FILE")
fi
executor_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
private_api_compose="$executor_dir/compose.private-ssr-api.yml"
[[ -r $private_api_compose ]] || fail 'private SSR API Compose file unavailable'
cd -- "$state_dir"
state_dir=$(pwd -P)
exec {lock_fd}>"$state_dir/.release.lock"
flock -w 120 "$lock_fd" || fail 'another release holds the lock'

declare -A requested images sequences
components=(api store admin)
current="$state_dir/current.env"
previous="$state_dir/previous.env"
private_api_applied=false
for entry in "$@"; do
  kind=${entry%%=*}
  ref=${entry#*=}
  case "$kind" in api|store|admin) ;; *) fail 'unknown release component';; esac
  valid_image "$ref" || fail "invalid immutable image for $kind"
  [[ -z ${requested[$kind]:-} ]] || fail "duplicate $kind"
  requested[$kind]=$ref
done

if [[ -e $current ]]; then
  while IFS='=' read -r key value; do
    case "$key" in
      CAMBA_API_IMAGE|CAMBA_STORE_IMAGE|CAMBA_ADMIN_IMAGE)
        kind=${key#CAMBA_}; kind=${kind%_IMAGE}; kind=${kind,,}
        [[ -z ${images[$kind]:-} ]] && valid_image "$value" || fail 'current manifest contains an invalid image'
        images[$kind]=$value
        ;;
      CAMBA_API_SEQUENCE|CAMBA_STORE_SEQUENCE|CAMBA_ADMIN_SEQUENCE)
        kind=${key#CAMBA_}; kind=${kind%_SEQUENCE}; kind=${kind,,}
        [[ -z ${sequences[$kind]:-} ]] && valid_sequence "$value" || fail 'current manifest contains an invalid sequence'
        sequences[$kind]=$value
        ;;
      CAMBA_PRIVATE_SSR_API)
        [[ $value == 1 && $private_api_applied == false ]] || fail 'current manifest contains an invalid private SSR API setting'
        private_api_applied=true
        ;;
      *) fail 'current manifest contains an unexpected field';;
    esac
  done < "$current"
  for kind in "${components[@]}"; do
    [[ -n ${images[$kind]:-} && -n ${sequences[$kind]:-} ]] || fail 'current manifest is incomplete'
  done
fi

services=()
api_changed=false
manifest_changed=false
for kind in "${components[@]}"; do
  ref=${requested[$kind]:-}
  [[ -n $ref ]] || continue
  old_sequence=${sequences[$kind]:-0}
  if (( sequence < old_sequence )); then
    printf 'Ignored stale %s release %s\n' "$kind" "$sequence"
    continue
  fi
  if (( sequence == old_sequence )); then
    [[ $ref == "${images[$kind]}" ]] || fail "release sequence already points at another $kind digest"
    continue
  fi
  previous_image=${images[$kind]:-}
  images[$kind]=$ref
  sequences[$kind]=$sequence
  manifest_changed=true
  [[ $ref != "$previous_image" ]] || continue
  case "$kind" in
    api) api_changed=true; services+=(api api-fpm worker scheduler);;
    *) services+=("$kind");;
  esac
done
$manifest_changed || exit 0
for kind in "${components[@]}"; do
  [[ -n ${images[$kind]:-} ]] || fail 'first release must supply api, store, and admin'
done

image_services=("${services[@]}")
if ! $private_api_applied; then
  [[ " ${services[*]} " == *' api '* ]] || services+=(api)
  [[ " ${services[*]} " == *' store '* ]] || services+=(store)
fi

next=$(mktemp "$state_dir/.next.XXXXXXXX")
old=$(mktemp "$state_dir/.old.XXXXXXXX")
trap 'rm -f -- "$next" "$old"' EXIT
if [[ -f $current ]]; then cp -- "$current" "$old"; fi
for kind in "${components[@]}"; do
  printf 'CAMBA_%s_IMAGE=%s\nCAMBA_%s_SEQUENCE=%s\n' "${kind^^}" "${images[$kind]}" "${kind^^}" "${sequences[$kind]}" >>"$next"
done
printf 'CAMBA_PRIVATE_SSR_API=1\n' >>"$next"
if (( ${#services[@]} == 0 )); then
  mv -f -- "$next" "$current"
  printf 'Recorded release %s, images already current\n' "$sequence"
  exit 0
fi

compose() (
  local manifest=$1
  shift
  # Only the validated manifest controls image selection. Do not source runtime secrets.
  unset CAMBA_API_IMAGE CAMBA_STORE_IMAGE CAMBA_ADMIN_IMAGE
  export CAMBA_COMPOSE_PROJECT="$project"
  if grep -qxF 'CAMBA_PRIVATE_SSR_API=1' "$manifest"; then
    compose_files+=(-f "$private_api_compose")
  fi
  docker compose --project-name "$project" --env-file "$env_file" --env-file "$manifest" "${compose_files[@]}" "$@"
)

verify_private_api() {
  compose "$1" exec -T store node -e '
    const origin = "http://" + process.argv[1] + "-internal-api:8080";
    if (process.env.CAMBA_SSR_API_ORIGIN !== origin) throw new Error("Unexpected Store SSR API origin");
    fetch(origin + "/ready", { signal: AbortSignal.timeout(5000) }).then(response => {
      if (!response.ok) throw new Error("Private API readiness returned HTTP " + response.status);
    }).catch(error => {
      console.error("Store cannot reach the private Camba API:", error.message);
      process.exitCode = 1;
    });
  ' "$project"
}

compose "$next" config --quiet
if (( ${#image_services[@]} )); then
  compose "$next" pull "${image_services[@]}"
fi
if $api_changed; then
  compose "$next" --profile release run --rm --no-deps migrate
fi
if ! compose "$next" up -d --no-deps --wait --wait-timeout 120 "${services[@]}" ||
   { ! $private_api_applied && ! verify_private_api "$next"; }; then
  if [[ -s $old ]]; then
    compose "$old" up -d --no-deps --wait --wait-timeout 120 "${services[@]}" ||
      fail 'update and automatic image rollback failed; use the recorded current manifest'
    fail 'update failed; previous release restored, schema not reverted'
  fi
  fail 'first release did not become healthy; no manifest recorded, inspect the isolated services'
fi
if [[ -s $old ]]; then mv -f -- "$old" "$previous"; fi
mv -f -- "$next" "$current"
printf 'Applied release %s to: %s\n' "$sequence" "${services[*]}"
