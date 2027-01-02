#!/usr/bin/env bash
# Prints the next semantic version for HEAD, or nothing when no release is due.
# Implements the versioning table in standards/dev-bible.md. Run it inside the repo to release.
set -euo pipefail

readonly BREAKING_BODY_PATTERN='^BREAKING[ -]CHANGE:'
readonly BREAKING_SUBJECT_PATTERN='^[a-z]+(\([a-z0-9-]+\))?!:'
readonly FEATURE_PATTERN='^feat(\([a-z0-9-]+\))?!?:'
readonly FIRST_VERSION="0.1.0"
readonly FIX_PATTERN='^(fix|perf)(\([a-z0-9-]+\))?!?:'
readonly KIND_BREAKING="breaking"
readonly KIND_FEATURE="feature"
readonly KIND_FIX="fix"
readonly KIND_NONE="none"
readonly TAG_PREFIX="${TAG_PREFIX:-v}"

# Prints the newest release tag, or nothing before the first release. git describe reports a
# missing tag and a real failure the same way, so it runs only when a tag exists.
read_last_tag() {
    local pattern="${TAG_PREFIX}[0-9]*"
    local release_tags
    release_tags="$(git tag --merged HEAD --list "${pattern}")" || return
    if [ -z "${release_tags}" ]; then
        return
    fi
    git describe --tags --abbrev=0 --match "${pattern}"
}

log_since() {
    local tag="$1"
    local format="$2"
    local range="HEAD"
    if [ -n "${tag}" ]; then
        range="${tag}..HEAD"
    fi
    git log --no-merges --format="${format}" "${range}"
}

classify_change() {
    local subjects="$1"
    local bodies="$2"
    if grep -Eq "${BREAKING_SUBJECT_PATTERN}" <<< "${subjects}" || grep -Eq "${BREAKING_BODY_PATTERN}" <<< "${bodies}"; then
        echo "${KIND_BREAKING}"
    elif grep -Eq "${FEATURE_PATTERN}" <<< "${subjects}"; then
        echo "${KIND_FEATURE}"
    elif grep -Eq "${FIX_PATTERN}" <<< "${subjects}"; then
        echo "${KIND_FIX}"
    else
        echo "${KIND_NONE}"
    fi
}

bump() {
    local current="$1"
    local kind="$2"
    local major minor patch
    IFS=. read -r major minor patch <<< "${current}"
    if [ "${kind}" = "${KIND_BREAKING}" ] && [ "${major}" -gt 0 ]; then
        echo "$((major + 1)).0.0"
    elif [ "${kind}" = "${KIND_FIX}" ]; then
        echo "${major}.${minor}.$((patch + 1))"
    else
        echo "${major}.$((minor + 1)).0"
    fi
}

main() {
    local bodies kind subjects tag
    tag="$(read_last_tag)"
    # Assigned first so that a failing git log stops the script instead of reading as no changes.
    subjects="$(log_since "${tag}" '%s')"
    bodies="$(log_since "${tag}" '%b')"
    kind="$(classify_change "${subjects}" "${bodies}")"

    if [ "${kind}" = "${KIND_NONE}" ]; then
        return
    fi
    if [ -z "${tag}" ]; then
        echo "${FIRST_VERSION}"
        return
    fi
    bump "${tag#"${TAG_PREFIX}"}" "${kind}"
}

main "$@"
