#!/usr/bin/env bash
# Merges one pull request now, only when Paramorph Code Reviewer has approved its newest commit.
# GitHub cannot require that approval, because it counts reviews only from accounts that can write
# to the repo. See "Branches and pull requests" in standards/dev-bible.md.
#
# Usage: merge-approved.sh <repo> <number>
#   repo     "studio" or "." for the parent repo, or a submodule such as "core" or "paramorph-core"
#   number   the pull request's number
# It squashes into develop and makes a merge commit into main. It stops for a pull request that brings
# main back into develop, because the owner merges that one by hand.
# GitHub itself refuses while "ci / passed" is not green or a thread is open.
set -euo pipefail

# shellcheck source=lib/repos.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/repos.sh"

readonly APPROVED_STATE="APPROVED"
readonly CI_WORKFLOW_FILE="ci.yml"
readonly NUMBER_PATTERN='^[1-9][0-9]*$'
readonly OPEN_STATE="open"
readonly REPOSITORY_PREFIX="paramorph-"
# The login of the reviewer's GitHub App. It stands here and not in config.sh, because a change to
# this file waits for the owner.
readonly REVIEWER_LOGIN="paramorph-code-reviewer[bot]"
readonly STUDIO_ALIAS="studio"

usage() {
    fail "usage: merge-approved.sh <repo> <number>"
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
        fail "only pull requests into ${INTEGRATION_BRANCH} or ${RELEASE_BRANCH} are merged, not into '${base}'"
    fi
    echo "--squash"
}

commits_missing_from_develop() {
    local repository="$1"
    local head="$2"
    gh api --paginate "repos/${repository}/compare/${INTEGRATION_BRANCH}...${head}?per_page=100" --jq '.commits[].sha'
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
        fail "${head_commit} brings ${RELEASE_BRANCH} back into ${INTEGRATION_BRANCH}; the owner merges it by hand, with a merge commit"
    fi
}

# After the target branch is edited, the old green "ci / passed" stays the newest one until the new run reports.
require_finished_ci() {
    local repository="$1"
    local head_commit="$2"
    local unfinished_count
    unfinished_count="$(gh api "repos/${repository}/actions/workflows/${CI_WORKFLOW_FILE}/runs?head_sha=${head_commit}&per_page=100" \
        --jq '[.workflow_runs[] | select(.status != "completed")] | length')"
    if [ "${unfinished_count}" != "0" ]; then
        fail "a CI run of ${head_commit} is queued or running; try again when it has finished"
    fi
}

# GitHub lists reviews oldest first, and gh applies the filter to each page in turn, so the last line is the newest review.
newest_review_state() {
    local repository="$1"
    local number="$2"
    local head_commit="$3"
    gh api --paginate "repos/${repository}/pulls/${number}/reviews?per_page=100" --jq "
        .[] | select(.user.type == \"Bot\" and .user.login == \"${REVIEWER_LOGIN}\" and .commit_id == \"${head_commit}\")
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
        fail "the reviewer has not approved ${head_commit}, the newest commit of ${repository}#${number}: ${state:-no review}"
    fi
}

main() {
    if [ "$#" -ne 2 ] || [[ ! "$2" =~ ${NUMBER_PATTERN} ]]; then
        usage
    fi
    local number="$2"
    local repository pull state is_draft base head_commit method
    repository="$(github_repository_for "$(target_for "$1")")"
    pull="$(gh api "repos/${repository}/pulls/${number}" --jq '"\(.state) \(.draft) \(.base.ref) \(.head.sha)"')"
    read -r state is_draft base head_commit <<< "${pull}"
    if [ "${state}" != "${OPEN_STATE}" ]; then
        fail "${repository}#${number} is not open"
    fi
    if [ "${is_draft}" != "false" ]; then
        fail "${repository}#${number} is a draft"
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
