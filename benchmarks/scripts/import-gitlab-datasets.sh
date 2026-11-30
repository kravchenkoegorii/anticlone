#!/usr/bin/env bash
set -euo pipefail

: "${GITLAB_TOKEN:?GITLAB_TOKEN is required}"

root="artifacts/gitlab-import"
raw="$root/raw"
staging="$root/staging"
mkdir -p "$raw" "$staging"
rm -rf "$staging"/*

api='https://gitlab.com/api/v4'
projects_json="$root/projects.json"

curl -fsSL --retry 3 --header "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  "$api/groups/9486309/projects?include_subgroups=true&per_page=100&order_by=created_at&sort=desc" \
  -o "$projects_json.part1"

pages=$(jq -r 'length' "$projects_json.part1")
cat "$projects_json.part1" > "$projects_json"
page=2
while [ "$pages" -eq 100 ]; do
  curl -fsSL --retry 3 --header "PRIVATE-TOKEN: $GITLAB_TOKEN" \
    "$api/groups/9486309/projects?include_subgroups=true&per_page=100&page=$page&order_by=created_at&sort=desc" \
    -o "$projects_json.page$page"
  count=$(jq -r 'length' "$projects_json.page$page")
  jq -s 'add' "$projects_json" "$projects_json.page$page" > "$projects_json.next"
  mv "$projects_json.next" "$projects_json"
  pages="$count"
  page=$((page + 1))
done
rm -f "$projects_json.part1" "$projects_json.page"*

jq -r '.[] | select(.empty_repo == false) | [.id, .path_with_namespace, .default_branch] | @tsv' "$projects_json" > "$root/projects.tsv"

download_one() {
  local id="$1" branch="$2"
  local target="$raw/$id.zip"
  [ -s "$target" ] && return 0
  curl -fsSL --retry 3 --header "PRIVATE-TOKEN: $GITLAB_TOKEN" \
    "$api/projects/$id/repository/archive.zip?sha=$(python3 -c 'import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=""))' "$branch")" \
    -o "$target" || { rm -f "$target"; return 0; }
}
export -f download_one
export GITLAB_TOKEN api raw

cat "$root/projects.tsv" | awk -F '\t' '{print $1 "\t" $3}' | \
  xargs -P 8 -n 2 bash -c 'download_one "$@"' _

while IFS=$'\t' read -r id path branch; do
  archive="$raw/$id.zip"
  [ -s "$archive" ] || continue
  parts=( $(printf '%s' "$path" | tr '/' ' ') )
  [ "${#parts[@]}" -ge 5 ] || continue
  repo="${parts[${#parts[@]}-1]}"
  student="${parts[${#parts[@]}-2]}"
  course="${parts[${#parts[@]}-3]}"
  cohort="${parts[${#parts[@]}-4]}"
  group_key="${cohort}__${course}__${repo}"
  safe_group=$(printf '%s' "$group_key" | tr -cs '[:alnum:]._-' '_' | sed 's/^_//;s/_$//')
  safe_student=$(printf '%s' "$student" | tr -cs '[:alnum:]._-' '_' | sed 's/^_//;s/_$//')
  dest="$staging/$safe_group/$safe_student"
  mkdir -p "$dest"
  unzip -tq "$archive" >/dev/null 2>&1 || continue
  unzip -q -o "$archive" -d "$dest/.extract" >/dev/null 2>&1 || { rm -rf "$dest"; continue; }
  top=$(find "$dest/.extract" -mindepth 1 -maxdepth 1 -type d -print -quit)
  if [ -n "$top" ]; then
    for item in "$top"/*; do [ -e "$item" ] && mv "$item" "$dest/"; done
  else
    for item in "$dest/.extract"/*; do [ -e "$item" ] && mv "$item" "$dest/"; done
  fi
  rm -rf "$dest/.extract"
done < "$root/projects.tsv"

find "$staging" -mindepth 1 -maxdepth 1 -type d -print0 | while IFS= read -r -d '' group; do
  name=$(basename "$group")
  (cd "$staging" && zip -qr "../${name}.zip" "$name")
done

printf 'Downloaded projects: %s\n' "$(wc -l < "$root/projects.tsv" | tr -d ' ')"
printf 'Archives: %s\n' "$(find "$root" -maxdepth 1 -name '*.zip' | wc -l | tr -d ' ')"
