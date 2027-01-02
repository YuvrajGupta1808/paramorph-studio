#!/usr/bin/env bash
# Merges one pull request now, only when Paramorph Code Reviewer has approved its newest commit.
# GitHub cannot require that approval, because it counts reviews only from accounts that can write
# to the repo. See "Branches and pull requests" in standards/dev-bible.md.
#
# Usage: merge-approved.sh <repo> <number>
#   repo     "studio", or another repo such as "core" or "paramorph-core"
#   number   the pull request's number
# It squashes into develop and makes a merge commit into main. It stops for a pull request that brings
# main back into develop and for one from a fork, because the owner merges those by hand.
# GitHub itself refuses while "ci / passed" is not green or a thread is open.
#
# It loads no other file, not even config.sh, because a change to this file waits for the owner and a
# change to one that it loads would not.
set -euo pipefail

readonly APPROVED_STATE="APPROVED"
# Long enough for a merge or several pages of reviews, and short enough for somebody who waits for it.
readonly CALL_TIME_LIMIT_SECONDS=30
readonly CI_WORKFLOW_FILE="ci.yml"
readonly COMPLETED_STATUS="completed"
readonly GITHUB_OWNER="YuvrajGupta1808"
readonly INTEGRATION_BRANCH="develop"
readonly NAME_PATTERN='^[a-z]+(-[a-z]+)*$'
readonly NUMBER_PATTERN='^[1-9][0-9]*$'
readonly OPEN_STATE="open"
# The most that GitHub returns on one page.
readonly PAGE_SIZE=100
readonly READ_ATTEMPT_LIMIT=3
readonly READ_RETRY_WAIT_SECONDS=2
readonly RELEASE_BRANCH="main"
readonly REPOSITORY_PREFIX="paramorph-"
readonly REVIEWER_ACCOUNT_TYPE="Bot"
# The login of the reviewer's GitHub App.
readonly REVIEWER_LOGIN="paramorph-code-reviewer[bot]"

stop() {
    echo "error: $*" >&2
    exit 1
}

stop_with_usage() {
    stop "usage: merge-approved.sh <repo> <number>"
}

# Runs a command, and ends it and fails when its time is up. Perl keeps the time, because macOS has no
# timeout command. It kills the command itself, because gh ignores the signal of a bare alarm.
run_within_time_limit() {
    # shellcheck disable=SC2016 # The dollar signs are Perl's.
    perl -e '
        my ($seconds, @command) = @ARGV;
        my $child = fork() // die "cannot start a process: $!\n";
        if ($child == 0) {
            exec { $command[0] } @command or die "cannot run $command[0]: $!\n";
        }
        $SIG{ALRM} = sub { warn "no answer within $seconds seconds\n"; kill "KILL", $child };
        alarm $seconds;
        waitpid $child, 0;
        exit($? == 0 ? 0 : 1);
    ' "${CALL_TIME_LIMIT_SECONDS}" "$@"
}

# Prints the answer to one "gh api" call that changes nothing. A failed attempt prints none of its pages,
# because the next attempt starts again at the first one.
read_github() {
    local answer attempt
    for ((attempt = 1; attempt <= READ_ATTEMPT_LIMIT; attempt++)); do
        if answer="$(run_within_time_limit gh api "$@")"; then
            echo "${answer}"
            return
        fi
        if [ "${attempt}" -lt "${READ_ATTEMPT_LIMIT}" ]; then
            sleep "${READ_RETRY_WAIT_SECONDS}"
        fi
    done
    stop "GitHub could not be read in ${READ_ATTEMPT_LIMIT} attempts: $1"
}

# Turns "studio", "core" or "paramorph-core" into the repo's full name on GitHub.
build_repository_name() {
    local name="$1"
    echo "${GITHUB_OWNER}/${REPOSITORY_PREFIX}${name#"${REPOSITORY_PREFIX}"}"
}

choose_merge_method() {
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

list_commits_missing_from_develop() {
    local repository="$1"
    local head="$2"
    read_github "repos/${repository}/compare/${INTEGRATION_BRANCH}...${head}?per_page=${PAGE_SIZE}" --paginate --jq '.commits[].sha'
}

# A squash would leave main's commits out of develop. It compares commits and not branch names,
# because a work branch can bring main back too.
require_no_release_commits() {
    local repository="$1"
    local head_commit="$2"
    local head_commits release_commits shared_commits
    head_commits="$(list_commits_missing_from_develop "${repository}" "${head_commit}")"
    release_commits="$(list_commits_missing_from_develop "${repository}" "${RELEASE_BRANCH}")"
    # No commit stands twice in one list, so one that does in both together is in each of them.
    shared_commits="$(sort <<< "${head_commits}"$'\n'"${release_commits}" | uniq -d)"
    if [ -n "${shared_commits}" ]; then
        stop "${head_commit} brings ${RELEASE_BRANCH} back into ${INTEGRATION_BRANCH}; the owner merges it by hand, with a merge commit"
    fi
}

# After the target branch is edited, the old green "ci / passed" stays the newest one until the new run reports.
require_finished_ci() {
    local repository="$1"
    local head_commit="$2"
    local unfinished_count
    unfinished_count="$(read_github "repos/${repository}/actions/workflows/${CI_WORKFLOW_FILE}/runs?head_sha=${head_commit}&per_page=${PAGE_SIZE}" \
        --jq "[.workflow_runs[] | select(.status != \"${COMPLETED_STATUS}\")] | length")"
    if [ "${unfinished_count}" != "0" ]; then
        stop "a CI run of ${head_commit} is queued or running; try again when it has finished"
    fi
}

# GitHub lists reviews oldest first, and gh applies the filter to each page in turn, so the last line is the newest review.
read_newest_review_state() {
    local repository="$1"
    local number="$2"
    local head_commit="$3"
    read_github "repos/${repository}/pulls/${number}/reviews?per_page=${PAGE_SIZE}" --paginate --jq "
        .[] | select(.user.type == \"${REVIEWER_ACCOUNT_TYPE}\" and .user.login == \"${REVIEWER_LOGIN}\" and .commit_id == \"${head_commit}\")
        | .state" \
        | tail -n 1
}

require_approval() {
    local repository="$1"
    local number="$2"
    local head_commit="$3"
    local state
    state="$(read_newest_review_state "${repository}" "${number}" "${head_commit}")"
    if [ "${state}" != "${APPROVED_STATE}" ]; then
        stop "the reviewer has not approved ${head_commit}, the newest commit of ${repository}#${number}: ${state:-no review}"
    fi
}

# It asks only once, because a merge can go through when only its answer is lost.
merge_pull_request() {
    local repository="$1"
    local number="$2"
    local method="$3"
    local head_commit="$4"
    if ! run_within_time_limit gh pr merge "${number}" --repo "${repository}" "${method}" --match-head-commit "${head_commit}"; then
        stop "the merge of ${repository}#${number} failed, or it went through and its answer was lost; run this again: \"is not open\" means that it is merged or closed"
    fi
}

main() {
    if [ "$#" -ne 2 ] || [[ ! "$1" =~ ${NAME_PATTERN} ]] || [[ ! "$2" =~ ${NUMBER_PATTERN} ]]; then
        stop_with_usage
    fi
    local number="$2"
    local repository pull state is_draft base head_repository head_commit method
    repository="$(build_repository_name "$1")"
    pull="$(read_github "repos/${repository}/pulls/${number}" --jq '"\(.state) \(.draft) \(.base.ref) \(.head.repo.full_name) \(.head.sha)"')"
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
    method="$(choose_merge_method "${base}")"
    if [ "${base}" = "${INTEGRATION_BRANCH}" ]; then
        require_no_release_commits "${repository}" "${head_commit}"
    fi
    require_finished_ci "${repository}" "${head_commit}"
    require_approval "${repository}" "${number}" "${head_commit}"
    merge_pull_request "${repository}" "${number}" "${method}" "${head_commit}"
    echo "Merged ${repository}#${number} into ${base} (${method#--})."
}

main "$@"
