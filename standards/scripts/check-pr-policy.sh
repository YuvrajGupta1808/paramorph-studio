#!/usr/bin/env bash
# Checks one pull request against the branch, title, plan and attribution rules in standards/dev-bible.md.
#
# Usage: HEAD_REF=<branch> BASE_REF=<branch> PR_TITLE=<title> [PR_BODY=<description>] \
#            check-pr-policy.sh <changed-files-list> [commit-messages-file]
# The list is a text file with one changed path per line. The optional second file
# holds the full message of every commit in the pull request.
set -euo pipefail

readonly AI_ATTRIBUTION_PATTERN='co-authored-by:.*(anthropic|chatgpt|claude|codex|copilot|cursor|devin|gemini|openai)|generated (with|by) .*(chatgpt|claude|codex|copilot|cursor|devin|gemini|openai)|noreply@anthropic\.com'
readonly BOT_BRANCH_PATTERN='^dependabot/'
readonly HOTFIX_PREFIX='hotfix/'
readonly INTEGRATION_BRANCH="${INTEGRATION_BRANCH:-develop}"
readonly PLAN_PATH_PATTERN='^\.plans/'
readonly PLAN_REQUIRED_PREFIX='feature/'
readonly RELEASE_BRANCH="${RELEASE_BRANCH:-main}"
readonly TITLE_MAX_LENGTH=100
readonly TITLE_PATTERN='^(build|chore|ci|docs|feat|fix|perf|refactor|revert|test)(\([a-z0-9-]+\))?!?: [^ ].*$'
readonly WORK_BRANCH_PATTERN='^(chore|docs|feature|fix|hotfix|refactor|test)/[a-z0-9][a-z0-9._-]*$'

failure_count=0

report() {
    echo "FAIL $1: $2" >&2
    failure_count=$((failure_count + 1))
}

is_long_lived_branch() {
    [ "$1" = "${INTEGRATION_BRANCH}" ] || [ "$1" = "${RELEASE_BRANCH}" ]
}

check_branch_name() {
    local head="$1"
    if is_long_lived_branch "${head}" || [[ "${head}" =~ ${BOT_BRANCH_PATTERN} ]]; then
        return
    fi
    if [[ ! "${head}" =~ ${WORK_BRANCH_PATTERN} ]]; then
        report "branch" "branch '${head}' must look like feature/<name>, fix/<name>, chore/<name>, docs/<name>, refactor/<name>, test/<name> or hotfix/<name>, in lower case"
    fi
}

check_target() {
    local head="$1"
    local base="$2"
    if [ "${base}" = "${RELEASE_BRANCH}" ] && [ "${head}" != "${INTEGRATION_BRANCH}" ] && [[ "${head}" != "${HOTFIX_PREFIX}"* ]]; then
        report "target" "'${RELEASE_BRANCH}' accepts only '${INTEGRATION_BRANCH}' and ${HOTFIX_PREFIX}* branches, not '${head}'"
    fi
    if [ "${base}" = "${INTEGRATION_BRANCH}" ] && [[ "${head}" == "${HOTFIX_PREFIX}"* ]]; then
        report "target" "a hotfix targets '${RELEASE_BRANCH}', then '${RELEASE_BRANCH}' is merged back into '${INTEGRATION_BRANCH}'"
    fi
}

check_title() {
    local title="$1"
    if [[ ! "${title}" =~ ${TITLE_PATTERN} ]]; then
        report "title" "title '${title}' is not a Conventional Commit such as 'feat: add proof check'"
    fi
    if [ "${#title}" -gt "${TITLE_MAX_LENGTH}" ]; then
        report "title" "title is ${#title} characters, the limit is ${TITLE_MAX_LENGTH}"
    fi
}

check_plan() {
    local head="$1"
    local changed_files="$2"
    if [[ "${head}" != "${PLAN_REQUIRED_PREFIX}"* ]]; then
        return
    fi
    if ! grep -Eq "${PLAN_PATH_PATTERN}" "${changed_files}"; then
        report "plan" "a ${PLAN_REQUIRED_PREFIX}* pull request must add or update a plan under .plans/"
    fi
}

check_attribution() {
    local description="$1"
    local commit_messages="$2"
    if grep -Eiq "${AI_ATTRIBUTION_PATTERN}" <<< "${description}"; then
        report "attribution" "the pull request description credits an AI tool; remove that line"
    fi
    if [ -f "${commit_messages}" ] && grep -Eiq "${AI_ATTRIBUTION_PATTERN}" "${commit_messages}"; then
        report "attribution" "a commit on this branch credits an AI tool; rewrite that commit message"
    fi
}

main() {
    local changed_files="${1:?usage: check-pr-policy.sh <changed-files-list> [commit-messages-file]}"
    local commit_messages="${2:-}"
    : "${HEAD_REF:?HEAD_REF is required}" "${BASE_REF:?BASE_REF is required}" "${PR_TITLE:?PR_TITLE is required}"

    check_branch_name "${HEAD_REF}"
    check_target "${HEAD_REF}" "${BASE_REF}"
    check_title "${PR_TITLE}"
    check_plan "${HEAD_REF}" "${changed_files}"
    check_attribution "${PR_BODY:-}" "${commit_messages}"

    if [ "${failure_count}" -gt 0 ]; then
        echo "${failure_count} policy check(s) failed. See standards/dev-bible.md." >&2
        exit 1
    fi
    echo "All policy checks passed."
}

main "$@"
