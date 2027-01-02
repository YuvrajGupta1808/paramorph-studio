#!/usr/bin/env bash
# Tests for the scripts in standards/scripts/. Run from anywhere: bash standards/scripts/tests/run.sh
set -euo pipefail

# The directories come first because the constants below are built from them.
SCRIPTS_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SCRIPTS_DIRECTORY
STANDARDS_DIRECTORY="$(cd "${SCRIPTS_DIRECTORY}/.." && pwd)"
readonly STANDARDS_DIRECTORY
readonly WORKFLOWS_DIRECTORY="${STANDARDS_DIRECTORY}/../.github/workflows"
readonly CONFIGURE_GITHUB="${SCRIPTS_DIRECTORY}/configure-github.sh"
readonly EXIT_FAIL=1
readonly EXIT_PASS=0
# The GitHub Actions App's ID on github.com. Only its "ci / passed" may count.
readonly GITHUB_ACTIONS_APP_ID=15368
readonly MERGE_APPROVED="${SCRIPTS_DIRECTORY}/merge-approved.sh"
readonly NEXT_VERSION="${SCRIPTS_DIRECTORY}/next-version.sh"
readonly POLICY="${SCRIPTS_DIRECTORY}/check-pr-policy.sh"
readonly REUSABLE_CI_WORKFLOW="${WORKFLOWS_DIRECTORY}/reusable-ci.yml"
readonly REUSABLE_RELEASE_WORKFLOW="${WORKFLOWS_DIRECTORY}/reusable-release.yml"
readonly REVIEWER_DIRECTORY="${STANDARDS_DIRECTORY}/../reviewer"
# The reviewer runs TypeScript without a build step, which Node does from version 24.
readonly REVIEWER_NODE_MAJOR=24
readonly RULESETS_DIRECTORY="${STANDARDS_DIRECTORY}/github-settings/rulesets"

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

# Runs a command without its output and prints whether it passed or failed.
print_exit_code() {
    if "$@" > /dev/null 2>&1; then
        echo "${EXIT_PASS}"
    else
        echo "${EXIT_FAIL}"
    fi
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

next_version_exit_code() {
    print_exit_code next_version_in "$1"
}

# Runs next-version.sh in repository $1 with a git whose command $2 fails, and prints its exit code.
run_next_version_with_failing_git() {
    local bin_directory="${WORK_DIRECTORY}/fake-git-bin"
    mkdir -p "${bin_directory}"
    cat > "${bin_directory}/git" <<'FAKE_GIT'
#!/usr/bin/env bash
if [ "$1" = "${FAILING_GIT_COMMAND}" ]; then
    exit 128
fi
exec "${REAL_GIT}" "$@"
FAKE_GIT
    chmod +x "${bin_directory}/git"
    (cd "$1" && print_exit_code env FAILING_GIT_COMMAND="$2" PATH="${bin_directory}:${PATH}" REAL_GIT="$(command -v git)" \
        bash "${NEXT_VERSION}")
}

test_next_version() {
    local repository git_command

    repository="$(new_repository)"
    assert_equals "the version cannot be worked out without a commit" "${EXIT_FAIL}" "$(next_version_exit_code "${repository}")"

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

    for git_command in describe log tag; do
        assert_equals "the version cannot be worked out when git ${git_command} fails" "${EXIT_FAIL}" \
            "$(run_next_version_with_failing_git "${repository}" "${git_command}")"
    done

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
    print_exit_code env BASE_REF="${base}" HEAD_REF="${head}" PR_BODY="${description}" PR_TITLE="${title}" \
        bash "${POLICY}" "${changed_files}" "${commit_messages}"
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

# Builds a copy of the parent repo with one empty submodule of this name.
new_studio_with_submodule() {
    local name="$1"
    local studio
    studio="$(new_repository)"
    cp -R "${STANDARDS_DIRECTORY}" "${studio}/"
    git config --file "${studio}/.gitmodules" "submodule.${name}.path" "${name}"
    git config --file "${studio}/.gitmodules" "submodule.${name}.url" "https://github.com/example/${name}.git"
    git init --quiet "${studio}/${name}"
    echo "${studio}"
}

# Builds a copy of the parent repo with one submodule, "child", that has the old
# AGENTS.md layout, notes above the managed block and CLAUDE.md as a link to it,
# SECURITY.md still at its root, another license, and .coderabbit.yaml, which left the standard.
new_studio_with_legacy_child() {
    local studio
    studio="$(new_studio_with_submodule child)"
    printf '# child\n\nChild-only note.\n\n<!-- paramorph-standards:start -->\nold rules\n<!-- paramorph-standards:end -->\n' \
        > "${studio}/child/AGENTS.md"
    ln -s AGENTS.md "${studio}/child/CLAUDE.md"
    echo "Another license" > "${studio}/child/LICENSE"
    echo "# Security" > "${studio}/child/SECURITY.md"
    echo "reviews: {}" > "${studio}/child/.coderabbit.yaml"
    echo "${studio}"
}

sync_exit_code() {
    print_exit_code bash "$1/standards/scripts/sync-standards.sh" "${@:2}"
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
    assert_equals "the sync removes a file that left the standard" "absent" "$(path_state "${studio}/child/.coderabbit.yaml")"
    assert_equals "the sync replaces another license" "$(cat "${STANDARDS_DIRECTORY}/sync-to-non-forks/LICENSE")" "$(cat "${studio}/child/LICENSE")"
    assert_equals "the check passes after the sync" "${EXIT_PASS}" "$(sync_exit_code "${studio}" --check)"

    touch "${studio}/child/.coderabbit.yaml"
    assert_equals "the check fails while a repo still has a file that left the standard" "${EXIT_FAIL}" "$(sync_exit_code "${studio}" --check)"
}

test_sync_fork_license() {
    local studio
    studio="$(new_studio_with_submodule app)"
    echo "The fork's own license" > "${studio}/app/LICENSE"

    bash "${studio}/standards/scripts/sync-standards.sh" > /dev/null
    assert_equals "the sync leaves a fork's license alone" "The fork's own license" "$(cat "${studio}/app/LICENSE")"
}

test_sync_fork_own_file() {
    local own_file studio
    studio="$(new_studio_with_submodule app)"
    own_file="${studio}/standards/sync-to-one-repo/app/.github/dependabot.yml"
    mkdir -p "$(dirname "${own_file}")"
    echo "version: 2" > "${own_file}"

    bash "${studio}/standards/scripts/sync-standards.sh" > /dev/null
    assert_equals "a fork gets its own version too" "$(cat "${own_file}")" "$(cat "${studio}/app/.github/dependabot.yml")"
}

test_sync_own_file() {
    local own_file shared_file studio
    studio="$(new_studio_with_submodule child)"
    own_file="${studio}/standards/sync-to-one-repo/child/.github/dependabot.yml"
    shared_file="${studio}/standards/sync-to-all-repos/.github/dependabot.yml"
    mkdir -p "$(dirname "${own_file}")"
    echo "version: 2" > "${own_file}"

    bash "${studio}/standards/scripts/sync-standards.sh" > /dev/null
    assert_equals "a repo's own version replaces the shared file" "$(cat "${own_file}")" "$(cat "${studio}/child/.github/dependabot.yml")"
    assert_equals "the other repos still get the shared file" "$(cat "${shared_file}")" "$(cat "${studio}/.github/dependabot.yml")"
    assert_equals "the check passes with a repo's own version" "${EXIT_PASS}" "$(sync_exit_code "${studio}" --check)"

    cp "${shared_file}" "${studio}/child/.github/dependabot.yml"
    assert_equals "the check fails while a repo has the shared file instead of its own" "${EXIT_FAIL}" "$(sync_exit_code "${studio}" --check)"
}

test_sync_unknown_repo() {
    local studio
    studio="$(new_studio_with_submodule child)"
    git config --file "${studio}/.gitmodules" --rename-section "submodule.child" "submodule.other-name"

    assert_equals "the sync fails for a submodule that is not named like its path" "${EXIT_FAIL}" "$(sync_exit_code "${studio}")"
    assert_equals "it copies nothing there" "" "$(ls -A "${studio}/child" | grep -vx '.git')"
}

# A folder with a wrong name would be copied nowhere, and a shared entry that is missing in a
# repo's own dependabot.yml would pass the check. Nothing else would say so.
test_one_repo_folders() {
    local folder own_file shared_file
    shared_file="${STANDARDS_DIRECTORY}/sync-to-all-repos/.github/dependabot.yml"
    for folder in "${STANDARDS_DIRECTORY}"/sync-to-one-repo/*/; do
        assert_equals "$(basename "${folder}") is a linked repo" "1" \
            "$(grep -c "/$(basename "${folder}")\.git$" "${STANDARDS_DIRECTORY}/../.gitmodules")"
    done
    for own_file in "${STANDARDS_DIRECTORY}"/sync-to-one-repo/*/.github/dependabot.yml; do
        assert_equals "${own_file#"${STANDARDS_DIRECTORY}/"} starts with the shared file" "$(cat "${shared_file}")" \
            "$(head -n "$(wc -l < "${shared_file}")" "${own_file}")"
    done
}

# --- clear-archived-plans.sh -------------------------------------------------

# Builds a copy of the parent repo with one submodule, "child", that has an
# active plan and an archived one beside the archive's .gitkeep.
new_studio_with_archived_plan() {
    local studio
    studio="$(new_studio_with_submodule child)"
    mkdir -p "${studio}/.plans/archive" "${studio}/child/.plans/archive"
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
    local studio
    studio="$(new_studio_with_archived_plan)"

    bash "${studio}/standards/scripts/clear-archived-plans.sh" > /dev/null
    assert_equals "the clear removes an archived plan" "absent" "$(path_state "${studio}/child/.plans/archive/0012-upload.md")"
    assert_equals "the clear keeps the archive folder" "present" "$(path_state "${studio}/child/.plans/archive/.gitkeep")"
    assert_equals "the clear keeps an active plan" "present" "$(path_state "${studio}/child/.plans/0013-proof-score.md")"

    rm -r "${studio}/child/.plans"
    assert_equals "the clear fails for a repo without an archive" "${EXIT_FAIL}" \
        "$(print_exit_code bash "${studio}/standards/scripts/clear-archived-plans.sh" child)"
}

# --- configure-github.sh and merge-approved.sh --------------------------------

# Puts a fake gh first on the PATH. It logs every call and its input. For "gh api <path>" it
# answers from FAKE_GH_RESPONSES, a JSON object of path to body, applying any --jq filter,
# so the scripts run without GitHub. With --paginate it also answers "<path>&page=2", as real gh
# does: each page through the filter on its own. The path "pr merge" stands for the merge itself.
# The body "unreadable" makes the call fail and "hanging" keeps it from ending. A body with a first_answer
# gives its later_answer from the second call of that path on. A fake sleep logs each wait and takes no time.
install_fake_gh() {
    local bin_directory="${WORK_DIRECTORY}/fake-bin"
    mkdir -p "${bin_directory}"
    cat > "${bin_directory}/gh" <<'FAKE_GH'
#!/usr/bin/env bash
printf 'CALL %s\n' "$*" >> "${FAKE_GH_LOG}"
pages=("")
path=""
filter=""
previous=""
for argument in "$@"; do
    case "${previous}" in
        --input) if [ "${argument}" = "-" ]; then cat >> "${FAKE_GH_LOG}"; else cat "${argument}" >> "${FAKE_GH_LOG}"; fi ;;
        --jq) filter="${argument}" ;;
    esac
    if [ -z "${path}" ] && [[ "${argument}" == repos/* ]] && [ "$1" = "api" ]; then
        path="${argument}"
    fi
    if [ "${argument}" = "--paginate" ]; then
        pages=("" "&page=2")
    fi
    previous="${argument}"
done
if [ "$1 $2" = "pr merge" ]; then
    path="pr merge"
fi
call_number="$(grep -cF -- " ${path} " "${FAKE_GH_LOG}")"
for page in "${pages[@]}"; do
    body="$(jq --compact-output --arg path "${path}${page}" --argjson call_number "${call_number}" '
        .[$path] // empty
        | if type != "object" or (has("first_answer") | not) then . elif $call_number == 1 then .first_answer else .later_answer end
    ' <<< "${FAKE_GH_RESPONSES:-{\}}")"
    case "${body}" in
        '"hanging"') exec /bin/sleep 60 ;;
        '"unreadable"') exit 1 ;;
        ?*) jq --raw-output "${filter:-.}" <<< "${body}" ;;
    esac
done
FAKE_GH
    cat > "${bin_directory}/sleep" <<'FAKE_SLEEP'
#!/usr/bin/env bash
printf 'WAIT %s\n' "$*" >> "${FAKE_GH_LOG}"
FAKE_SLEEP
    chmod +x "${bin_directory}/gh" "${bin_directory}/sleep"
    echo "${bin_directory}"
}

# Saves its input as a command named $1 and prints the directory, to be put on the PATH.
install_fake_command() {
    local directory
    directory="$(mktemp -d "${WORK_DIRECTORY}/fake-command.XXXXXX")"
    cat > "${directory}/$1"
    chmod +x "${directory}/$1"
    echo "${directory}"
}

# Runs a script with the fake gh, which answers from $1. Its calls land in gh.log, which starts empty.
run_with_fake_gh() {
    local responses="$1"
    shift
    local bin_directory
    bin_directory="$(install_fake_gh)"
    : > "${WORK_DIRECTORY}/gh.log"
    env FAKE_GH_LOG="${WORK_DIRECTORY}/gh.log" FAKE_GH_RESPONSES="${responses}" PATH="${bin_directory}:${PATH}" bash "$@"
}

# Prints the exit code of a script that runs with the fake gh.
fake_gh_exit_code() {
    print_exit_code run_with_fake_gh "$@"
}

gh_log_count() {
    grep -c -- "$1" "${WORK_DIRECTORY}/gh.log" || true
}

test_configure_github() {
    assert_equals "the settings are applied" "${EXIT_PASS}" "$(fake_gh_exit_code "{}" "${CONFIGURE_GITHUB}" .)"
    assert_equals "the settings leave auto-merge alone" "0" "$(gh_log_count 'allow_auto_merge')"
    assert_equals "the settings script stops for a repo that is not linked" "${EXIT_FAIL}" "$(fake_gh_exit_code "{}" "${CONFIGURE_GITHUB}" unlinked-repo)"
}

readonly HEAD_COMMIT="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
readonly OLD_COMMIT="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
readonly RELEASE_COMMIT="cccccccccccccccccccccccccccccccccccccccc"
readonly REVIEWER_LOGIN="paramorph-code-reviewer[bot]"
readonly STUDIO_PATH="repos/YuvrajGupta1808/paramorph-studio"
readonly STUDIO_REPOSITORY="YuvrajGupta1808/paramorph-studio"

# Builds one review: its state, then the commit, the author's login and the author's type.
review_of() {
    jq --null-input --compact-output --arg state "$1" --arg commit "${2:-${HEAD_COMMIT}}" --arg login "${3:-${REVIEWER_LOGIN}}" --arg type "${4:-Bot}" \
        '{ commit_id: $commit, state: $state, user: { login: $login, type: $type } }'
}

# Builds the answers for an approved pull request 12 with finished CI, in a repo whose main holds a
# commit that develop lacks. $1 is a jq filter that changes them: $pull, $runs, $reviews, $second_page,
# $head_commits, $more_head_commits and $release_commits name their paths.
merge_responses() {
    jq --null-input --compact-output \
        --arg pull "${STUDIO_PATH}/pulls/12" \
        --arg runs "${STUDIO_PATH}/actions/workflows/ci.yml/runs?head_sha=${HEAD_COMMIT}&per_page=100" \
        --arg reviews "${STUDIO_PATH}/pulls/12/reviews?per_page=100" \
        --arg second_page "${STUDIO_PATH}/pulls/12/reviews?per_page=100&page=2" \
        --arg head_commits "${STUDIO_PATH}/compare/develop...${HEAD_COMMIT}?per_page=100" \
        --arg more_head_commits "${STUDIO_PATH}/compare/develop...${HEAD_COMMIT}?per_page=100&page=2" \
        --arg release_commits "${STUDIO_PATH}/compare/develop...main?per_page=100" \
        --arg commit "${HEAD_COMMIT}" --arg release_commit "${RELEASE_COMMIT}" --arg repository "${STUDIO_REPOSITORY}" --argjson approval "$(review_of APPROVED)" '
        {
            ($pull): { base: { ref: "develop" }, draft: false, head: { repo: { full_name: $repository }, sha: $commit }, state: "open" },
            ($runs): { workflow_runs: [{ status: "completed" }] },
            ($reviews): [$approval],
            ($head_commits): { commits: [{ sha: $commit }] },
            ($release_commits): { commits: [{ sha: $release_commit }] }
        } | '"${1:-.}"
}

merge_exit_code() {
    fake_gh_exit_code "$(merge_responses "${1:-.}")" "${MERGE_APPROVED}" "${2:-studio}" 12
}

# Prints what the script says about an approved pull request. $1 changes the answers, as in merge_responses, and the
# script gets the other arguments. Its errors land in merge-errors.log and its calls in gh.log.
merge_output() {
    local responses
    responses="$(merge_responses "$1")"
    shift
    run_with_fake_gh "${responses}" "${MERGE_APPROVED}" "$@" 2> "${WORK_DIRECTORY}/merge-errors.log" || true
}

# Checks that the script fails and merges nothing.
assert_not_merged() {
    local name="$1"
    shift
    assert_equals "the merge stops for ${name}" "${EXIT_FAIL} 0" "$(merge_exit_code "$@") $(gh_log_count 'CALL pr merge')"
}

test_merge_approved() {
    local broken_sort status
    assert_not_merged "a closed pull request" '.[$pull].state = "closed"'
    assert_not_merged "a draft" '.[$pull].draft = true'
    assert_not_merged "a pull request that cannot be read" '.[$pull] = "unreadable"'
    assert_not_merged "a pull request from a fork" '.[$pull].head.repo.full_name = "someone/paramorph-studio"'
    assert_not_merged "a pull request from a fork that is gone" '.[$pull].head.repo = null'
    assert_not_merged "another target branch" '.[$pull].base.ref = "feature/other"'
    assert_not_merged "a repo that does not exist" "." paramorph-unknown
    assert_equals "a repo name with a path in it stops before the first call" "${EXIT_FAIL} 0" "$(merge_exit_code . "studio/../paramorph-core") $(gh_log_count 'CALL')"
    for status in in_progress queued; do
        assert_not_merged "a CI run that is ${status}" ".[\$runs].workflow_runs += [{ status: \"${status}\" }]"
    done
    assert_not_merged "an empty answer about CI runs" 'del(.[$runs])'
    assert_not_merged "CI runs that cannot be read" '.[$runs] = "unreadable"'

    assert_not_merged "main itself into develop" '.[$release_commits].commits += [{ sha: $commit }]'
    assert_not_merged "a work branch that brings main back" '.[$head_commits].commits += [{ sha: $release_commit }]'
    assert_not_merged "a work branch with main's commit on a later page" '.[$more_head_commits] = { commits: [{ sha: $release_commit }] }'
    assert_not_merged "commits of the branch that cannot be read" '.[$head_commits] = "unreadable"'
    assert_not_merged "commits of main that cannot be read" '.[$release_commits] = "unreadable"'
    broken_sort="$(printf '#!/usr/bin/env bash\nexit 1\n' | install_fake_command sort)"
    PATH="${broken_sort}:${PATH}" assert_not_merged "commits that cannot be sorted"

    assert_not_merged "no review" '.[$reviews] = []'
    assert_not_merged "a review of an older commit" ".[\$reviews] = [$(review_of APPROVED "${OLD_COMMIT}")]"
    assert_not_merged "a dismissed approval" ".[\$reviews] = [$(review_of DISMISSED)]"
    assert_not_merged "a review that leaves it to the owner" ".[\$reviews] += [$(review_of COMMENTED)]"
    assert_not_merged "a request for changes on a later page than the approval" ".[\$second_page] = [$(review_of CHANGES_REQUESTED)]"
    assert_not_merged "a later page of reviews that cannot be read" '.[$second_page] = "unreadable"'
    assert_not_merged "an approval by another account" ".[\$reviews] = [$(review_of APPROVED "" "someone" User)]"
    assert_not_merged "an approval by another bot" ".[\$reviews] = [$(review_of APPROVED "" "other[bot]")]"
    assert_not_merged "an approval by a person with the App's login" ".[\$reviews] = [$(review_of APPROVED "" "" User)]"
}

# The pull request is approved, so a script that ignored a third argument would merge it.
test_merge_approved_arguments() {
    local arguments
    for arguments in "studio" "studio 12 --dry-run" "studio 12x"; do
        # shellcheck disable=SC2086 # The words are separate arguments.
        merge_output . ${arguments}
        assert_equals "the arguments '${arguments}' stop the script with its usage, before the first call" \
            "error: usage: merge-approved.sh <repo> <number> 0" "$(cat "${WORK_DIRECTORY}/merge-errors.log") $(gh_log_count 'CALL')"
    done
}

test_merge_approved_refusal() {
    local refusal='."pr merge" = "unreadable"'

    assert_equals "the script fails when GitHub refuses the merge" "${EXIT_FAIL} 1" "$(merge_exit_code "${refusal}") $(gh_log_count 'CALL pr merge')"
    assert_equals "it does not say that a refused pull request is merged" "" "$(merge_output "${refusal}" studio 12)"
    assert_equals "it says how to find out whether the merge went through" "1" "$(grep -c 'run this again: "is not open"' "${WORK_DIRECTORY}/merge-errors.log" || true)"
    assert_equals "it says that a merged pull request is merged" "Merged ${STUDIO_REPOSITORY}#12 into develop (squash)." "$(merge_output . studio 12)"
}

test_merge_approved_repository() {
    local core_responses name
    core_responses="$(merge_responses)"
    core_responses="${core_responses//paramorph-studio/paramorph-core}"

    for name in core paramorph-core; do
        assert_equals "the name ${name} is known" "${EXIT_PASS}" "$(fake_gh_exit_code "${core_responses}" "${MERGE_APPROVED}" "${name}" 12)"
        assert_equals "the name ${name} leads to paramorph-core" "1" "$(gh_log_count 'CALL pr merge 12 --repo YuvrajGupta1808/paramorph-core ')"
    done
}

test_merge_approved_retries() {
    local path
    for path in head_commits pull release_commits reviews runs; do
        assert_equals "a merge goes on when the read of ${path} fails once" "${EXIT_PASS} 1" \
            "$(merge_exit_code ".[\$${path}] |= { first_answer: \"unreadable\", later_answer: . }") $(gh_log_count 'WAIT')"
    done
    assert_equals "a page that was read before a failure does not count twice" "${EXIT_PASS}" \
        "$(merge_exit_code '.[$more_head_commits] = { first_answer: "unreadable", later_answer: { commits: [] } }')"
    assert_equals "a read that always fails is tried three times, with a wait in between" "${EXIT_FAIL} 3 2" \
        "$(merge_exit_code '.[$pull] = "unreadable"') $(gh_log_count 'CALL') $(gh_log_count 'WAIT')"
}

test_merge_approved_time_limit() {
    local short_limit
    # The script gives perl "-e", the program, the seconds and the command. This perl changes the seconds to 2.
    short_limit="$(printf '#!/usr/bin/env bash\nexec /usr/bin/perl "$1" "$2" 2 "${@:4}"\n' | install_fake_command perl)"

    assert_equals "a read that hangs is ended and tried again" "${EXIT_PASS} 1" \
        "$(PATH="${short_limit}:${PATH}" merge_exit_code '.[$pull] |= { first_answer: "hanging", later_answer: . }') $(gh_log_count 'WAIT')"
    assert_equals "a merge that hangs is ended and not tried again" "${EXIT_FAIL} 1" \
        "$(PATH="${short_limit}:${PATH}" merge_exit_code '."pr merge" = "hanging"') $(gh_log_count 'CALL pr merge')"
}

test_merge_approved_method() {
    local merge_call="CALL pr merge 12 --repo ${STUDIO_REPOSITORY}"

    assert_equals "an approved pull request is merged" "${EXIT_PASS}" "$(merge_exit_code)"
    assert_equals "it is squashed into develop, at the approved commit, with no other option" "1" "$(gh_log_count "${merge_call} --squash --match-head-commit ${HEAD_COMMIT}$")"

    assert_equals "a later approval counts" "${EXIT_PASS}" \
        "$(merge_exit_code ".[\$reviews] = [$(review_of CHANGES_REQUESTED)] | .[\$second_page] = [$(review_of APPROVED)]")"
    assert_equals "a branch is merged when main holds nothing that develop lacks" "${EXIT_PASS}" "$(merge_exit_code '.[$release_commits].commits = []')"
    assert_equals "a merge into main succeeds, also for a hotfix, whose branch holds commits of main" "${EXIT_PASS}" \
        "$(merge_exit_code '.[$pull].base.ref = "main" | .[$head_commits].commits += [{ sha: $release_commit }]')"
    assert_equals "it makes a merge commit into main" "1" "$(gh_log_count "${merge_call} --merge --match-head-commit ${HEAD_COMMIT}$")"
}

# Prints the App ID a ruleset accepts "ci / passed" from.
ci_check_app_id() {
    jq --raw-output '.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[] | select(.context == "ci / passed") | .integration_id' "$1"
}

test_rulesets() {
    assert_equals "develop accepts ci / passed only from GitHub Actions" "${GITHUB_ACTIONS_APP_ID}" "$(ci_check_app_id "${RULESETS_DIRECTORY}/develop.json")"
    assert_equals "main accepts ci / passed only from GitHub Actions" "${GITHUB_ACTIONS_APP_ID}" "$(ci_check_app_id "${RULESETS_DIRECTORY}/main.json")"
}

# --- workflow steps ----------------------------------------------------------

# Prints the shell script of the step named $2 in workflow $1, from a "run: |" block or a
# one-line "run:". It stops at the next step, so a step with no run prints nothing.
print_workflow_step_script() {
    awk -v step="      - name: $2" '
        $0 == step { in_step = 1; next }
        in_step && /^      - / { exit }
        in_step && /^        run: \|$/ { in_run = 1; next }
        in_step && !in_run && /^        run: / { sub(/^        run: /, ""); print; exit }
        in_run && /^          / { sub(/^          /, ""); print; next }
        in_run && /^$/ { print; next }
        in_run { exit }
    ' "$1"
}

# Prints one top-level env value of workflow $1, such as POLICY_SCRIPT.
print_workflow_env_value() {
    awk -v name="$2" '$1 == name ":" { print $2; exit }' "$1"
}

# Prints every script that a workflow names and this repo lacks. The policy script's previous
# path is left out, because only main still has a file there.
print_missing_workflow_scripts() {
    local previous_policy_script script_path
    previous_policy_script="$(print_workflow_env_value "${REUSABLE_CI_WORKFLOW}" PREVIOUS_POLICY_SCRIPT)"
    grep -ohE '[A-Za-z0-9_./-]+\.sh' "${WORKFLOWS_DIRECTORY}"/*.yml | sort -u | while IFS= read -r script_path; do
        if [ "${script_path}" != "${previous_policy_script}" ] && [ ! -f "${STANDARDS_DIRECTORY}/../${script_path}" ]; then
            echo "${script_path}"
        fi
    done
}

test_workflow_scripts() {
    assert_equals "every script that a workflow names exists" "" "$(print_missing_workflow_scripts)"
}

# --- .github/workflows/reusable-ci.yml: the stack step ----------------------

# Runs the stack step as repo $1, in a checkout that holds only the file $2, and prints its
# exit code, then the scripts line it wrote to GITHUB_OUTPUT.
run_stack_step() {
    local repository_name="$1"
    local tracked_file="$2"
    local output_file="${WORK_DIRECTORY}/stack-step.output"
    local repository scripts_test_runner standards_repository exit_code
    scripts_test_runner="$(print_workflow_env_value "${REUSABLE_CI_WORKFLOW}" SCRIPTS_TEST_RUNNER)"
    standards_repository="$(print_workflow_env_value "${REUSABLE_CI_WORKFLOW}" STANDARDS_REPOSITORY)"
    repository="$(new_repository)"
    mkdir -p "${repository}/$(dirname "${tracked_file}")"
    touch "${repository}/${tracked_file}"
    git -C "${repository}" add .
    : > "${output_file}"
    print_workflow_step_script "${REUSABLE_CI_WORKFLOW}" "Find the stacks in this repo" > "${WORK_DIRECTORY}/stack-step.sh"
    exit_code="$(cd "${repository}" && print_exit_code env GITHUB_OUTPUT="${output_file}" GITHUB_REPOSITORY="${repository_name}" \
        SCRIPTS_TEST_RUNNER="${scripts_test_runner}" STANDARDS_REPOSITORY="${standards_repository}" \
        bash -e "${WORK_DIRECTORY}/stack-step.sh")"
    echo "${exit_code} $(grep '^scripts=' "${output_file}" || true)"
}

test_stack_step() {
    local studio="YuvrajGupta1808/paramorph-studio"

    assert_equals "the stack step finds paramorph-studio's script tests" "${EXIT_PASS} scripts=true" \
        "$(run_stack_step "${studio}" standards/scripts/tests/run.sh)"
    assert_equals "the stack step fails when paramorph-studio's script tests are missing" "${EXIT_FAIL} " \
        "$(run_stack_step "${studio}" README.md)"
    assert_equals "the stack step passes in a repo without script tests" "${EXIT_PASS} scripts=false" \
        "$(run_stack_step example/child README.md)"
}

# --- .github/workflows/reusable-ci.yml: the policy step ---------------------

# Runs the policy step in a copy of main laid out as $1 ("new", "old" or "none"), with the
# pull request title $2, and prints its exit code.
run_policy_step() {
    local layout="$1"
    local title="$2"
    local main_checkout="${WORK_DIRECTORY}/main-${layout}"
    local policy_script previous_policy_script bin_directory
    policy_script="$(print_workflow_env_value "${REUSABLE_CI_WORKFLOW}" POLICY_SCRIPT)"
    previous_policy_script="$(print_workflow_env_value "${REUSABLE_CI_WORKFLOW}" PREVIOUS_POLICY_SCRIPT)"
    rm -rf "${main_checkout}"
    mkdir -p "${main_checkout}"
    case "${layout}" in
        new) mkdir -p "${main_checkout}/$(dirname "${policy_script}")" && cp "${POLICY}" "${main_checkout}/${policy_script}" ;;
        old) mkdir -p "${main_checkout}/$(dirname "${previous_policy_script}")" && cp "${POLICY}" "${main_checkout}/${previous_policy_script}" ;;
    esac
    print_workflow_step_script "${REUSABLE_CI_WORKFLOW}" "Check branch name, title, plan and attribution" > "${WORK_DIRECTORY}/policy-step.sh"
    bin_directory="$(install_fake_gh)"
    (cd "${main_checkout}" && print_exit_code env BASE_REF=develop FAKE_GH_LOG="${WORK_DIRECTORY}/gh.log" \
        GITHUB_REPOSITORY=example/child HEAD_REF=chore/example PATH="${bin_directory}:${PATH}" POLICY_SCRIPT="${policy_script}" \
        PR_BODY="" PR_NUMBER=1 PR_TITLE="${title}" PREVIOUS_POLICY_SCRIPT="${previous_policy_script}" \
        RUNNER_TEMP="${WORK_DIRECTORY}" bash -e "${WORK_DIRECTORY}/policy-step.sh")
}

test_policy_step() {
    local good_title="chore: tidy the standards"
    local bad_title="Tidy the standards"

    assert_equals "the policy step finds the script at its new path" "${EXIT_PASS}" "$(run_policy_step new "${good_title}")"
    assert_equals "the policy step still fails a bad title at the new path" "${EXIT_FAIL}" "$(run_policy_step new "${bad_title}")"
    assert_equals "the policy step falls back to main's old path" "${EXIT_PASS}" "$(run_policy_step old "${good_title}")"
    assert_equals "the policy step still fails a bad title at the old path" "${EXIT_FAIL}" "$(run_policy_step old "${bad_title}")"
    assert_equals "the policy step fails when main has neither path" "${EXIT_FAIL}" "$(run_policy_step none "${good_title}")"
}

# --- .github/workflows/reusable-release.yml: the version step --------------

# Runs the version step with a next-version.sh that is $1 ("working", "silent", "failing" or
# "missing"), and prints its exit code, then what it wrote to GITHUB_OUTPUT.
run_version_step() {
    local script_state="$1"
    local studio_checkout="${WORK_DIRECTORY}/release-${script_state}"
    local output_file="${WORK_DIRECTORY}/release-${script_state}.output"
    local exit_code
    rm -rf "${studio_checkout}"
    mkdir -p "${studio_checkout}/standards/scripts"
    : > "${output_file}"
    case "${script_state}" in
        working) printf 'echo 1.2.3\n' > "${studio_checkout}/standards/scripts/next-version.sh" ;;
        silent) : > "${studio_checkout}/standards/scripts/next-version.sh" ;;
        failing) printf 'exit 1\n' > "${studio_checkout}/standards/scripts/next-version.sh" ;;
    esac
    print_workflow_step_script "${REUSABLE_RELEASE_WORKFLOW}" "Work out the next version" > "${WORK_DIRECTORY}/version-step.sh"
    # Through env, because this file has its own read-only STANDARDS_DIRECTORY.
    exit_code="$(print_exit_code env GITHUB_OUTPUT="${output_file}" STANDARDS_DIRECTORY="${studio_checkout}" \
        bash -e "${WORK_DIRECTORY}/version-step.sh")"
    echo "${exit_code} $(cat "${output_file}")"
}

test_version_step() {
    assert_equals "the version step writes the version" "${EXIT_PASS} version=1.2.3" "$(run_version_step working)"
    assert_equals "the version step passes with an empty version when no release is due" "${EXIT_PASS} version=" "$(run_version_step silent)"
    assert_equals "the version step fails when next-version.sh fails" "${EXIT_FAIL} " "$(run_version_step failing)"
    assert_equals "the version step fails when next-version.sh is missing" "${EXIT_FAIL} " "$(run_version_step missing)"
}

# --- reviewer/ ----------------------------------------------------------------

test_reviewer() {
    local node_command="${PARAMORPH_NODE_PATH:-node}"
    local log="${WORK_DIRECTORY}/reviewer-tests.log"
    local major exit_code node_directory
    major="$("${node_command}" --print 'process.versions.node.split(".")[0]' 2> /dev/null || echo 0)"
    if [ "${major}" -lt "${REVIEWER_NODE_MAJOR}" ]; then
        assert_equals "Node ${REVIEWER_NODE_MAJOR} or later runs the reviewer's tests (set PARAMORPH_NODE_PATH)" "${REVIEWER_NODE_MAJOR}" "${major}"
        return
    fi
    exit_code="${EXIT_PASS}"
    # npm test holds the time limit of the tests, and npm runs the first node on the PATH.
    node_directory="$(dirname "$(command -v "${node_command}")")"
    (cd "${REVIEWER_DIRECTORY}" && PATH="${node_directory}:${PATH}" npm test) > "${log}" 2>&1 || exit_code="${EXIT_FAIL}"
    if [ "${exit_code}" != "${EXIT_PASS}" ]; then
        cat "${log}"
    fi
    assert_equals "the reviewer's unit tests pass" "${EXIT_PASS}" "${exit_code}"
}

main() {
    test_attribution_policy
    test_clear_archived_plans
    test_configure_github
    test_merge_approved
    test_merge_approved_arguments
    test_merge_approved_method
    test_merge_approved_refusal
    test_merge_approved_repository
    test_merge_approved_retries
    test_merge_approved_time_limit
    test_next_version
    test_one_repo_folders
    test_policy
    test_policy_step
    test_reviewer
    test_rulesets
    test_stack_step
    test_sync_agent_file
    test_sync_fork_license
    test_sync_fork_own_file
    test_sync_own_file
    test_sync_unknown_repo
    test_version_step
    test_workflow_scripts

    echo "${passed_count} passed, ${failed_count} failed"
    if [ "${failed_count}" -gt 0 ]; then
        exit "${EXIT_FAIL}"
    fi
}

main "$@"
