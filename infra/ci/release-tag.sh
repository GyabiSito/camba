#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'camba release tag: %s\n' "$*" >&2; exit 1; }

mode=${1:-}
commit=${GITHUB_SHA:?}
sequence=${GITHUB_RUN_NUMBER:?}
repository=${GITHUB_REPOSITORY,,}
[[ $commit =~ ^[a-f0-9]{40}$ && $commit == "$(git rev-parse HEAD)" ]] || fail 'expected the checked-out commit'
[[ $sequence =~ ^[1-9][0-9]{0,11}$ ]] || fail 'invalid release sequence'
[[ $repository =~ ^[a-z0-9._-]+/[a-z0-9._-]+$ ]] || fail 'invalid repository name'

tag="v2.0.$sequence"
tag_ref="refs/tags/$tag"
components=(api store admin)
declare -A images=()

valid_digest() {
  local prefix="ghcr.io/$repository-$1@sha256:" value=$2
  [[ $value == "$prefix"* && ${value#"$prefix"} =~ ^[a-f0-9]{64}$ ]]
}

read_tag() {
  local ref=$1 message line kind offset=1
  local -a manifest
  [[ $(git cat-file -t "$ref") == tag ]] || fail "$ref must be an annotated release tag"
  tagged_commit=$(git rev-parse --verify "$ref^{commit}")
  message=$(git for-each-ref --format='%(contents)' "$ref")
  mapfile -t manifest <<< "$message"
  [[ ${#manifest[@]} == 4 && ${manifest[0]} == "commit=$tagged_commit" ]] || fail "$ref has an invalid manifest"
  for kind in "${components[@]}"; do
    line=${manifest[offset++]}
    [[ $line == "$kind="* ]] && valid_digest "$kind" "${line#*=}" || fail "$ref has an invalid $kind digest"
    images[$kind]=${line#*=}
  done
}

case "$mode" in
  plan)
    if git show-ref --verify --quiet "$tag_ref"; then
      read_tag "$tag_ref"
      [[ $tagged_commit == "$commit" ]] || fail "$tag already identifies a different commit"
      for kind in "${components[@]}"; do
        printf '%s_needed=false\n%s=%s\n' "$kind" "$kind" "${images[$kind]}"
      done
      exit 0
    fi

    previous=$(git tag --list 'v2.0.*' --sort=-version:refname | sed -nE '/^v2\.0\.[1-9][0-9]{0,11}$/p' | sed -n '1p')
    base=unknown
    if [[ -n $previous ]]; then
      (( ${previous##*.} < sequence )) || fail 'a newer release is already recorded'
      read_tag "refs/tags/$previous"
      base=$tagged_commit
      git merge-base --is-ancestor "$base" "$commit" || fail 'previous release is outside the current main history'
    fi
    scope=$(bash infra/ci/changes.sh "$base" "$commit")
    for kind in "${components[@]}"; do
      if grep -qx "$kind=true" <<< "$scope"; then
        printf '%s_needed=true\n' "$kind"
      else
        printf '%s_needed=false\n%s=%s\n' "$kind" "$kind" "${images[$kind]}"
      fi
    done
    ;;
  record)
    if git show-ref --verify --quiet "$tag_ref"; then
      read_tag "$tag_ref"
      [[ $tagged_commit == "$commit" ]] || fail "$tag already identifies a different commit"
    fi
    manifest="commit=$commit"
    for kind in "${components[@]}"; do
      name="${kind^^}_IMAGE"
      value=${!name:-}
      valid_digest "$kind" "$value" || fail "invalid $kind digest"
      if [[ -n ${images[$kind]:-} && ${images[$kind]} != "$value" ]]; then
        fail "$tag already records a different $kind digest"
      fi
      manifest+=$'\n'"$kind=$value"
    done
    if [[ ${#images[@]} == 0 ]]; then
      printf '%s\n' "$manifest" | git -c user.name='github-actions[bot]' \
        -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
        tag --annotate --cleanup=verbatim --file=- "$tag" "$commit"
      git push origin "$tag_ref:$tag_ref" >&2
    fi
    printf 'version=%s\n' "$tag"
    read_tag "$tag_ref"
    for kind in "${components[@]}"; do
      printf '%s=%s\n' "$kind" "${images[$kind]}"
    done
    ;;
  *) fail 'expected plan or record';;
esac
