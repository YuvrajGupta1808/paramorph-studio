#!/usr/bin/env bash
# Merges one pull request now, only when Paramorph Code Reviewer has approved its newest commit.
# GitHub cannot require that approval, because it counts reviews only from accounts that can write
# to the repo. See "Branches and pull requests" in standards/dev-bible.md.
#
# Usage: merge-approved.sh <repo> <number>
#   repo     "studio" or "." for the parent repo, or a submodule such as "core" or "paramorph-core"
#   number   the pull request's number
# It squashes into develop and makes a merge commit into main. It stops for a pull request that brings
# main back into develop and for one from a fork, because the owner merges those by hand.
# GitHub itself refuses while "ci / passed" is not green or a thread is open.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly APPROVED_STATE="APPROVED"
readonly CI_WORKFLOW_FILE="ci.yml"
readonly COMPLETED_STATUS="completed"
readonly NUMBER_PATTERN='^[1-9][0-9]*$'
readonly OPEN_STATE="open"
# The most that GitHub returns on one page.
readonly PAGE_SIZE=100
readonly REPOSITORY_PREFIX="paramorph-"
readonly REVIEWER_ACCOUNT_TYPE="Bot"
# The login of the reviewer's GitHub App. It stands here and not in config.sh, because a change to
# this file waits for the owner.
readonly REVIEWER_LOGIN="paramorph-code-reviewer[bot]"
readonly STUDIO_ALIAS="studio"

# Its own, and not fail from lib/repos.sh, so that every check here ends the script by code that waits for the owner.
stop() {
    echo "error: $*" >&2
    exit 1
}

usage() {
    stop "usage: merge-approved.sh <repo> <number>"
}

# Turns "studio", "core" or "paramorph-core" into a target that lib/repos.sh knows.
target_for() {
    local name="$1"
    if [ "${name}" = "${STUDIO_ALIAS}" ] || [ "${name}" = "${PARENT_REPOSITORY}" ]; then
        echo "${PARENT_TARGET}"
        return
    fi
    echo "${name#"${REPOSITORY_PREFIX}"}"
}

merge_method_for() {
    local base="$1"
    if [ "${base}" = "${RELEASE_BRANCH}" ]; then
        echo "--merge"
        return
    fi
    if [ "${base}" != "${INTEGRATION_BRANCH}" ]; then
        stop "only pull requests into ${INTEGRATION_BRANCH} or ${RELEASE_BRANCH} are merged, not into '${base}'"
    fi
    echo "--squash"
}

commits_missing_from_develop() {
    local repository="$1"
    local head="$2"
    gh api --paginate "repos/${repository}/compare/${INTEGRATION_BRANCH}...${head}?per_page=${PAGE_SIZE}" --jq '.commits[].sha'
}

# A squash would leave main's commits out of develop. It compares commits and not branch names,
# because a work branch can bring main back too.
require_no_release_commits() {
    local repository="$1"
    local head_commit="$2"
    local head_commits release_commits shared_commits
    head_commits="$(commits_missing_from_develop "${repository}" "${head_commit}")"
    release_commits="$(commits_missing_from_develop "${repository}" "${RELEASE_BRANCH}")"
    shared_commits="$(comm -12 <(sort <<< "${head_commits}") <(sort <<< "${release_commits}"))"
    if [ -n "${shared_commits}" ]; then
        stop "${head_commit} brings ${RELEASE_BRANCH} back into ${INTEGRATION_BRANCH}; the owner merges it by hand, with a merge commit"
    fi
}

# After the target branch is edited, the old green "ci / passed" stays the newest one until the new run reports.
require_finished_ci() {
    local repository="$1"
    local head_commit="$2"
    local unfinished_count
    unfinished_count="$(gh api "repos/${repository}/actions/workflows/${CI_WORKFLOW_FILE}/runs?head_sha=${head_commit}&per_page=${PAGE_SIZE}" \
        --jq "[.workflow_runs[] | select(.status != \"${COMPLETED_STATUS}\")] | length")"
    if [ "${unfinished_count}" != "0" ]; then
        stop "a CI run of ${head_commit} is queued or running; try again when it has finished"
    fi
}

# GitHub lists reviews oldest first, and gh applies the filter to each page in turn, so the last line is the newest review.
newest_review_state() {
    local repository="$1"
    local number="$2"
    local head_commit="$3"
    gh api --paginate "repos/${repository}/pulls/${number}/reviews?per_page=${PAGE_SIZE}" --jq "
        .[] | select(.user.type == \"${REVIEWER_ACCOUNT_TYPE}\" and .user.login == \"${REVIEWER_LOGIN}\" and .commit_id == \"${head_commit}\")
        | .state" \
        | tail -n 1
}

require_approval() {
    local repository="$1"
    local number="$2"
    local head_commit="$3"
    local state
    state="$(newest_review_state "${repository}" "${number}" "${head_commit}")"
    if [ "${state}" != "${APPROVED_STATE}" ]; then
        stop "the reviewer has not approved ${head_commit}, the newest commit of ${repository}#${number}: ${state:-no review}"
    fi
}

main() {
    if [ "$#" -ne 2 ] || [[ ! "$2" =~ ${NUMBER_PATTERN} ]]; then
        usage
    fi
    local number="$2"
    local repository pull state is_draft base head_repository head_commit method
    repository="$(github_repository_for "$(target_for "$1")")"
    pull="$(gh api "repos/${repository}/pulls/${number}" --jq '"\(.state) \(.draft) \(.base.ref) \(.head.repo.full_name) \(.head.sha)"')"
    read -r state is_draft base head_repository head_commit <<< "${pull}"
    if [ "${state}" != "${OPEN_STATE}" ]; then
        stop "${repository}#${number} is not open"
    fi
    if [ "${is_draft}" != "false" ]; then
        stop "${repository}#${number} is a draft"
    fi
    if [ "${head_repository}" != "${repository}" ]; then
        stop "${repository}#${number} comes from a fork; the owner merges it by hand"
    fi
    method="$(merge_method_for "${base}")"
    if [ "${base}" = "${INTEGRATION_BRANCH}" ]; then
        require_no_release_commits "${repository}" "${head_commit}"
    fi
    require_finished_ci "${repository}" "${head_commit}"
    require_approval "${repository}" "${number}" "${head_commit}"
    gh pr merge "${number}" --repo "${repository}" "${method}" --match-head-commit "${head_commit}"
    echo "Merged ${repository}#${number} into ${base} (${method#--})."
}

main "$@"
