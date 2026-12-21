#!/usr/bin/env bash
# Tests for the scripts in scripts/. Run from anywhere: bash scripts/tests/run.sh
set -euo pipefail

SCRIPTS_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SCRIPTS_DIRECTORY
readonly CLEAR_ARCHIVED_PLANS="${SCRIPTS_DIRECTORY}/clear-archived-plans.sh"
readonly EXIT_FAIL=1
readonly CODERABBIT_CONFIG="${SCRIPTS_DIRECTORY}/../standards/sync-to-all-repos/.coderabbit.yaml"
readonly EXIT_PASS=0
readonly NEXT_VERSION="${SCRIPTS_DIRECTORY}/next-version.sh"
readonly POLICY="${SCRIPTS_DIRECTORY}/check-pr-policy.sh"
readonly STUDIO_DIRECTORY="${SCRIPTS_DIRECTORY}/.."

WORK_DIRECTORY="$(mktemp -d)"
readonly WORK_DIRECTORY
trap 'rm -rf "${WORK_DIRECTORY}"' EXIT

failed_count=0
passed_count=0

assert_equals() {
    local name="$1"
    local expected="$2"
    local actual="$3"
    if [ "${expected}" = "${actual}" ]; then
        passed_count=$((passed_count + 1))
        return
    fi
    echo "FAIL ${name}: expected '${expected}', got '${actual}'"
    failed_count=$((failed_count + 1))
}

# --- next-version.sh ---------------------------------------------------------

new_repository() {
    local directory
    directory="$(mktemp -d "${WORK_DIRECTORY}/repo.XXXXXX")"
    git -C "${directory}" init --quiet --initial-branch main
    git -C "${directory}" config user.email "tests@example.invalid"
    git -C "${directory}" config user.name "Tests"
    git -C "${directory}" config commit.gpgsign false
    echo "${directory}"
}

commit() {
    local directory="$1"
    shift
    local arguments=()
    local message
    for message in "$@"; do
        arguments+=(-m "${message}")
    done
    git -C "${directory}" commit --quiet --allow-empty "${arguments[@]}"
}

next_version_in() {
    (cd "$1" && bash "${NEXT_VERSION}")
}

test_next_version() {
    local repository

    repository="$(new_repository)"
    commit "${repository}" "chore: add project standards"
    assert_equals "no release for chores only" "" "$(next_version_in "${repository}")"

    commit "${repository}" "fix: handle empty file"
    assert_equals "first release is 0.1.0 even for a fix" "0.1.0" "$(next_version_in "${repository}")"

    git -C "${repository}" tag v0.1.0
    assert_equals "no release when nothing follows the tag" "" "$(next_version_in "${repository}")"

    commit "${repository}" "fix(proof): round the match score"
    assert_equals "a fix raises patch" "0.1.1" "$(next_version_in "${repository}")"

    commit "${repository}" "perf: cache the mesh"
    assert_equals "perf counts as a fix" "0.1.1" "$(next_version_in "${repository}")"

    commit "${repository}" "feat: add rebuild"
    assert_equals "a feature raises minor and resets patch" "0.2.0" "$(next_version_in "${repository}")"

    commit "${repository}" "feat!: rename the proof endpoint"
    assert_equals "breaking before 1.0.0 raises minor" "0.2.0" "$(next_version_in "${repository}")"

    git -C "${repository}" tag v1.4.2
    commit "${repository}" "docs: explain the proof" "Mentions feat: and fix: in the body only."
    assert_equals "types in the body do not count" "" "$(next_version_in "${repository}")"

    commit "${repository}" "fix: reject files without a solid" "BREAKING CHANGE: such uploads now fail"
    assert_equals "a breaking footer raises major from 1.0.0" "2.0.0" "$(next_version_in "${repository}")"

    repository="$(new_repository)"
    commit "${repository}" "feat: start"
    git -C "${repository}" tag v1.0.0
    commit "${repository}" "refactor!: drop the old client"
    assert_equals "a breaking subject raises major from 1.0.0" "2.0.0" "$(next_version_in "${repository}")"
}

# --- check-pr-policy.sh ------------------------------------------------------

policy_exit_code() {
    local head="$1"
    local base="$2"
    local title="$3"
    local changed_path="$4"
    local description="${5:-}"
    local commit_message="${6:-}"
    local changed_files="${WORK_DIRECTORY}/changed-files.txt"
    local commit_messages="${WORK_DIRECTORY}/commit-messages.txt"
    echo "${changed_path}" > "${changed_files}"
    echo "${commit_message}" > "${commit_messages}"
    if HEAD_REF="${head}" BASE_REF="${base}" PR_TITLE="${title}" PR_BODY="${description}" \
        bash "${POLICY}" "${changed_files}" "${commit_messages}" > /dev/null 2>&1; then
        echo "${EXIT_PASS}"
    else
        echo "${EXIT_FAIL}"
    fi
}

test_policy() {
    local long_title
    long_title="feat: $(printf 'a%.0s' {1..100})"

    assert_equals "a feature with a plan passes" "${EXIT_PASS}" \
        "$(policy_exit_code "feature/proof-score" "develop" "feat(proof): add match score" ".plans/0012-proof-score.md")"
    assert_equals "a feature without a plan fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "feature/proof-score" "develop" "feat: add match score" "src/proof.ts")"
    assert_equals "archiving a plan counts as touching it" "${EXIT_PASS}" \
        "$(policy_exit_code "feature/proof-score" "develop" "feat: finish match score" ".plans/archive/0012-proof-score.md")"
    assert_equals "a fix needs no plan" "${EXIT_PASS}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts")"
    assert_equals "a breaking title passes" "${EXIT_PASS}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix!: reject empty files" "src/upload.ts")"
    assert_equals "a branch without a type fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "my-branch" "develop" "fix: handle empty file" "src/upload.ts")"
    assert_equals "an upper-case branch fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/Empty-File" "develop" "fix: handle empty file" "src/upload.ts")"
    assert_equals "a title without a type fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "Handle empty file" "src/upload.ts")"
    assert_equals "a capitalised type fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "Fix: handle empty file" "src/upload.ts")"
    assert_equals "a title over the limit fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "${long_title}" "src/upload.ts")"
    assert_equals "develop into main passes" "${EXIT_PASS}" \
        "$(policy_exit_code "develop" "main" "chore(release): weekly sync" "src/upload.ts")"
    assert_equals "a hotfix into main passes" "${EXIT_PASS}" \
        "$(policy_exit_code "hotfix/crash-on-upload" "main" "fix: stop crash on upload" "src/upload.ts")"
    assert_equals "a feature into main fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "feature/proof-score" "main" "feat: add match score" ".plans/0012-proof-score.md")"
    assert_equals "a hotfix into develop fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "hotfix/crash-on-upload" "develop" "fix: stop crash on upload" "src/upload.ts")"
    assert_equals "main back into develop passes" "${EXIT_PASS}" \
        "$(policy_exit_code "main" "develop" "chore: merge main back into develop" "src/upload.ts")"
    assert_equals "a dependabot branch passes" "${EXIT_PASS}" \
        "$(policy_exit_code "dependabot/github_actions/actions-1a2b" "develop" "chore(deps): bump the actions group with 2 updates" ".github/workflows/ci.yml")"
}

test_attribution_policy() {
    local ai_footer="Generated with [Claude Code](https://claude.com/claude-code)"
    local ai_trailer="Co-Authored-By: Claude <noreply@anthropic.com>"
    local human_trailer="Co-Authored-By: Ada Lovelace <ada@example.invalid>"

    assert_equals "a plain description and commit pass" "${EXIT_PASS}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts" "Fixes the upload." "fix: handle empty file")"
    assert_equals "an AI footer in the description fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts" "${ai_footer}" "fix: handle empty file")"
    assert_equals "an AI co-author on a commit fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts" "Fixes the upload." "${ai_trailer}")"
    assert_equals "a lower-case AI co-author on a commit fails" "${EXIT_FAIL}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts" "Fixes the upload." "co-authored-by: claude <x@example.invalid>")"
    assert_equals "a human co-author passes" "${EXIT_PASS}" \
        "$(policy_exit_code "fix/empty-file" "develop" "fix: handle empty file" "src/upload.ts" "Fixes the upload." "${human_trailer}")"
}

# --- sync-standards.sh -------------------------------------------------------

# Builds a copy of the parent repo with one submodule, "child", that has the old
# AGENTS.md layout, notes above the managed block and CLAUDE.md as a link to it,
# and SECURITY.md still at its root.
new_studio_with_legacy_child() {
    local studio
    studio="$(new_repository)"
    cp -R "${STUDIO_DIRECTORY}/scripts" "${STUDIO_DIRECTORY}/standards" "${studio}/"
    mkdir -p "${studio}/child"
    git config --file "${studio}/.gitmodules" submodule.child.path child
    git config --file "${studio}/.gitmodules" submodule.child.url https://github.com/example/child.git
    git -C "${studio}/child" init --quiet
    printf '# child\n\nChild-only note.\n\n<!-- paramorph-standards:start -->\nold rules\n<!-- paramorph-standards:end -->\n' \
        > "${studio}/child/AGENTS.md"
    ln -s AGENTS.md "${studio}/child/CLAUDE.md"
    echo "# Security" > "${studio}/child/SECURITY.md"
    echo "${studio}"
}

sync_exit_code() {
    if bash "$1/scripts/sync-standards.sh" "${@:2}" > /dev/null 2>&1; then
        echo "${EXIT_PASS}"
    else
        echo "${EXIT_FAIL}"
    fi
}

test_sync_agent_file() {
    local studio
    studio="$(new_studio_with_legacy_child)"

    assert_equals "the check fails while a repo still has AGENTS.md" "${EXIT_FAIL}" "$(sync_exit_code "${studio}" --check)"
    assert_equals "the sync succeeds" "${EXIT_PASS}" "$(sync_exit_code "${studio}")"
    assert_equals "the sync removes AGENTS.md" "absent" "$([ -e "${studio}/child/AGENTS.md" ] && echo present || echo absent)"
    assert_equals "the sync turns the CLAUDE.md link into a file" "file" "$([ -f "${studio}/child/CLAUDE.md" ] && [ ! -L "${studio}/child/CLAUDE.md" ] && echo file || echo link)"
    assert_equals "the sync keeps the repo's own notes" "1" "$(grep -c 'Child-only note.' "${studio}/child/CLAUDE.md")"
    assert_equals "the sync writes the Dev Bible" "1" "$(grep -c '^# Paramorph Dev Bible$' "${studio}/child/CLAUDE.md")"
    assert_equals "the sync removes SECURITY.md from the root" "absent" "$(path_state "${studio}/child/SECURITY.md")"
    assert_equals "the sync writes SECURITY.md into .github" "present" "$(path_state "${studio}/child/.github/SECURITY.md")"
    assert_equals "the check passes after the sync" "${EXIT_PASS}" "$(sync_exit_code "${studio}" --check)"
}

# --- clear-archived-plans.sh -------------------------------------------------

# Builds a copy of the parent repo with one submodule, "child", that has an
# active plan and an archived one beside the archive's .gitkeep.
new_studio_with_archived_plan() {
    local studio
    studio="$(new_repository)"
    cp -R "${STUDIO_DIRECTORY}/scripts" "${STUDIO_DIRECTORY}/standards" "${studio}/"
    mkdir -p "${studio}/.plans/archive" "${studio}/child/.plans/archive"
    git config --file "${studio}/.gitmodules" submodule.child.path child
    git config --file "${studio}/.gitmodules" submodule.child.url https://github.com/example/child.git
    touch "${studio}/.plans/archive/.gitkeep" "${studio}/child/.plans/archive/.gitkeep"
    echo "# Proof score" > "${studio}/child/.plans/0013-proof-score.md"
    echo "# Upload" > "${studio}/child/.plans/archive/0012-upload.md"
    echo "${studio}"
}

path_state() {
    if [ -e "$1" ]; then
        echo present
    else
        echo absent
    fi
}

test_clear_archived_plans() {
    local studio exit_code
    studio="$(new_studio_with_archived_plan)"

    bash "${studio}/scripts/clear-archived-plans.sh" > /dev/null
    assert_equals "the clear removes an archived plan" "absent" "$(path_state "${studio}/child/.plans/archive/0012-upload.md")"
    assert_equals "the clear keeps the archive folder" "present" "$(path_state "${studio}/child/.plans/archive/.gitkeep")"
    assert_equals "the clear keeps an active plan" "present" "$(path_state "${studio}/child/.plans/0013-proof-score.md")"

    rm -r "${studio}/child/.plans"
    exit_code="${EXIT_PASS}"
    bash "${studio}/scripts/clear-archived-plans.sh" child > /dev/null 2>&1 || exit_code="${EXIT_FAIL}"
    assert_equals "the clear fails for a repo without an archive" "${EXIT_FAIL}" "${exit_code}"
}

# --- standards/sync-to-all-repos/.coderabbit.yaml ---------------------------

# Prints the "enabled:" value of one block under "reviews:", such as auto_review.
coderabbit_review_setting() {
    awk -v block="$1" '
        /^[^ #]/ { in_reviews = ($0 == "reviews:") }
        in_reviews && /^  [^ #]/ { in_block = ($0 == "  " block ":") }
        in_reviews && in_block && $1 == "enabled:" { print $2; exit }
    ' "${CODERABBIT_CONFIG}"
}

test_coderabbit_config() {
    assert_equals "CodeRabbit reviews every pull request" "true" "$(coderabbit_review_setting auto_review)"
    assert_equals "CodeRabbit approves once blocking findings are resolved" "true" "$(coderabbit_review_setting auto_approvals)"
    assert_equals "CodeRabbit reviews pull requests into develop" "1" \
        "$(grep -cx '      - develop' "${CODERABBIT_CONFIG}")"
}

main() {
    test_next_version
    test_policy
    test_attribution_policy
    test_clear_archived_plans
    test_coderabbit_config
    test_sync_agent_file

    echo "${passed_count} passed, ${failed_count} failed"
    if [ "${failed_count}" -gt 0 ]; then
        exit "${EXIT_FAIL}"
    fi
}

main "$@"
