#!/usr/bin/env bash
# Tests for the scripts in standards/scripts/. Run from anywhere: bash standards/scripts/tests/run.sh
set -euo pipefail

# The directories come first because the constants below are built from them.
SCRIPTS_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly SCRIPTS_DIRECTORY
STANDARDS_DIRECTORY="$(cd "${SCRIPTS_DIRECTORY}/.." && pwd)"
readonly STANDARDS_DIRECTORY
readonly WORKFLOWS_DIRECTORY="${STANDARDS_DIRECTORY}/../.github/workflows"
readonly AUTO_MERGE="${SCRIPTS_DIRECTORY}/auto-merge.sh"
readonly CLAUDE_REVIEWER_RULESET="${STANDARDS_DIRECTORY}/github-settings/claude-reviewer/ruleset.json"
readonly CODERABBIT_CONFIG="${STANDARDS_DIRECTORY}/sync-to-all-repos/.coderabbit.yaml"
readonly CONFIGURE_GITHUB="${SCRIPTS_DIRECTORY}/configure-github.sh"
readonly EXIT_FAIL=1
readonly EXIT_PASS=0
# The GitHub Actions App's ID on github.com. Only its "ci / passed" may count.
readonly GITHUB_ACTIONS_APP_ID=15368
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

# Builds a copy of the parent repo with one submodule, "child", that has the old
# AGENTS.md layout, notes above the managed block and CLAUDE.md as a link to it,
# and SECURITY.md still at its root.
new_studio_with_legacy_child() {
    local studio
    studio="$(new_repository)"
    cp -R "${STANDARDS_DIRECTORY}" "${studio}/"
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
    assert_equals "the check passes after the sync" "${EXIT_PASS}" "$(sync_exit_code "${studio}" --check)"
}

# --- clear-archived-plans.sh -------------------------------------------------

# Builds a copy of the parent repo with one submodule, "child", that has an
# active plan and an archived one beside the archive's .gitkeep.
new_studio_with_archived_plan() {
    local studio
    studio="$(new_repository)"
    cp -R "${STANDARDS_DIRECTORY}" "${studio}/"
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

# --- configure-github.sh and auto-merge.sh ------------------------------------

# Puts a fake gh first on the PATH. It logs every call and its input. For "gh api <path>" it
# answers from FAKE_GH_RESPONSES, a JSON object of path to body, applying any --jq filter,
# so the scripts run without GitHub.
install_fake_gh() {
    local bin_directory="${WORK_DIRECTORY}/fake-bin"
    mkdir -p "${bin_directory}"
    cat > "${bin_directory}/gh" <<'FAKE_GH'
#!/usr/bin/env bash
printf 'CALL %s\n' "$*" >> "${FAKE_GH_LOG}"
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
    previous="${argument}"
done
body="$(jq --compact-output --arg path "${path}" '.[$path] // empty' <<< "${FAKE_GH_RESPONSES:-{\}}")"
if [ -z "${body}" ]; then
    exit 0
fi
if [ -n "${filter}" ]; then
    jq --raw-output "${filter}" <<< "${body}"
else
    echo "${body}"
fi
FAKE_GH
    chmod +x "${bin_directory}/gh"
    echo "${bin_directory}"
}

# Runs a script with the fake gh and prints its exit code. The calls land in gh.log.
fake_gh_exit_code() {
    local responses="$1"
    local app_id="$2"
    shift 2
    local bin_directory
    bin_directory="$(install_fake_gh)"
    : > "${WORK_DIRECTORY}/gh.log"
    print_exit_code env FAKE_GH_LOG="${WORK_DIRECTORY}/gh.log" FAKE_GH_RESPONSES="${responses}" \
        PARAMORPH_REVIEWER_APP_ID="${app_id}" PATH="${bin_directory}:${PATH}" bash "$@"
}

gh_log_count() {
    grep -c -- "$1" "${WORK_DIRECTORY}/gh.log" || true
}

readonly STUDIO_PATH="repos/YuvrajGupta1808/paramorph-studio"

# Answers for the rulesets list of the parent repo.
rulesets_response() {
    jq --null-input --compact-output --arg path "${STUDIO_PATH}/rulesets" --argjson rulesets "$1" '{($path): $rulesets}'
}

test_configure_github() {
    local active
    local disabled
    active="$(rulesets_response '[{"enforcement":"active","id":7,"name":"claude-reviewer"}]')"
    disabled="$(rulesets_response '[{"enforcement":"disabled","id":7,"name":"claude-reviewer"}]')"

    assert_equals "the default run succeeds" "${EXIT_PASS}" "$(fake_gh_exit_code "${active}" "" "${CONFIGURE_GITHUB}" .)"
    assert_equals "the default run never applies the claude-reviewer ruleset" "0" "$(gh_log_count '"Claude reviewer"')"
    assert_equals "the default run leaves auto-merge alone" "0" "$(gh_log_count 'allow_auto_merge')"

    assert_equals "the reviewer flag fails without an App ID" "${EXIT_FAIL}" "$(fake_gh_exit_code "${active}" "" "${CONFIGURE_GITHUB}" --claude-reviewer .)"
    assert_equals "the reviewer flag fails with an App ID that is not a number" "${EXIT_FAIL}" "$(fake_gh_exit_code "${active}" "12a" "${CONFIGURE_GITHUB}" --claude-reviewer .)"
    assert_equals "the reviewer flag changes nothing without an App ID" "0" "$(gh_log_count 'CALL api --method')"

    assert_equals "the reviewer flag succeeds once the ruleset is active" "${EXIT_PASS}" "$(fake_gh_exit_code "${active}" "123456" "${CONFIGURE_GITHUB}" --claude-reviewer .)"
    assert_equals "the reviewer ruleset requires the check from the given App only" "1" "$(gh_log_count '"integration_id": 123456')"
    assert_equals "the reviewer flag allows auto-merge" "1" "$(gh_log_count 'allow_auto_merge=true')"
    assert_equals "the reviewer flag applies nothing from the default run" "0" "$(gh_log_count 'vulnerability-alerts')"

    assert_equals "the reviewer flag fails when the ruleset is not active" "${EXIT_FAIL}" "$(fake_gh_exit_code "${disabled}" "123456" "${CONFIGURE_GITHUB}" --claude-reviewer .)"
    assert_equals "auto-merge stays off when the ruleset is not active" "0" "$(gh_log_count 'allow_auto_merge=true')"
}

# Builds the answers for a pull request into a branch, that branch's active rules and ruleset 7.
auto_merge_responses() {
    local state="$1"
    local base="$2"
    local rule_app_id="$3"
    local enforcement="$4"
    local include_rule="$5"
    jq --null-input --compact-output \
        --arg pull "${STUDIO_PATH}/pulls/12" --arg rules "${STUDIO_PATH}/rules/branches/${base}" --arg ruleset "${STUDIO_PATH}/rulesets/7" \
        --arg state "${state}" --arg base "${base}" --argjson app "${rule_app_id}" --arg enforcement "${enforcement}" --argjson include "${include_rule}" '
        {
            ($pull): { base: { ref: $base }, state: $state },
            ($rules): ([{ parameters: { required_status_checks: [{ context: "ci / passed", integration_id: 15368 }] }, ruleset_id: 3, type: "required_status_checks" }]
                + (if $include then [{ parameters: { required_status_checks: [{ context: "Claude reviewer", integration_id: $app }] }, ruleset_id: 7, type: "required_status_checks" }] else [] end)),
            ($ruleset): { enforcement: $enforcement }
        }'
}

auto_merge_exit_code() {
    fake_gh_exit_code "$1" "${2-123456}" "${AUTO_MERGE}" "${3:-studio}" "${4:-12}"
}

test_auto_merge() {
    local ready
    ready="$(auto_merge_responses open develop 123456 active true)"

    assert_equals "auto-merge turns on where the reviewer rule is active" "${EXIT_PASS}" "$(auto_merge_exit_code "${ready}")"
    assert_equals "auto-merge squashes into develop" "1" "$(gh_log_count 'CALL pr merge 12 --repo YuvrajGupta1808/paramorph-studio --auto --squash')"
    assert_equals "auto-merge never uses --admin" "0" "$(gh_log_count '--admin')"

    assert_equals "auto-merge into main succeeds" "${EXIT_PASS}" "$(auto_merge_exit_code "$(auto_merge_responses open main 123456 active true)")"
    assert_equals "auto-merge makes a merge commit into main" "1" "$(gh_log_count 'CALL pr merge 12 --repo YuvrajGupta1808/paramorph-studio --auto --merge')"

    assert_equals "auto-merge stops when the reviewer rule is missing" "${EXIT_FAIL}" "$(auto_merge_exit_code "$(auto_merge_responses open develop 123456 active false)")"
    assert_equals "auto-merge leaves the pull request alone when the rule is missing" "0" "$(gh_log_count 'CALL pr merge')"
    assert_equals "auto-merge stops when the reviewer ruleset is disabled" "${EXIT_FAIL}" "$(auto_merge_exit_code "$(auto_merge_responses open develop 123456 disabled true)")"
    assert_equals "auto-merge stops when the rule is tied to another app" "${EXIT_FAIL}" "$(auto_merge_exit_code "$(auto_merge_responses open develop 999 active true)")"
    assert_equals "auto-merge stops for another target branch" "${EXIT_FAIL}" "$(auto_merge_exit_code "$(auto_merge_responses open feature/other 123456 active true)")"
    assert_equals "auto-merge stops for a closed pull request" "${EXIT_FAIL}" "$(auto_merge_exit_code "$(auto_merge_responses closed develop 123456 active true)")"
    assert_equals "auto-merge stops without an App ID" "${EXIT_FAIL}" "$(auto_merge_exit_code "${ready}" "")"
    assert_equals "auto-merge stops for a number that is not one" "${EXIT_FAIL}" "$(auto_merge_exit_code "${ready}" 123456 studio 12x)"
    assert_equals "auto-merge never turned on in the failed runs" "0" "$(gh_log_count 'CALL pr merge')"
}

# Prints the App ID a ruleset accepts "ci / passed" from.
ci_check_app_id() {
    jq --raw-output '.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[] | select(.context == "ci / passed") | .integration_id' "$1"
}

test_rulesets() {
    assert_equals "develop accepts ci / passed only from GitHub Actions" "${GITHUB_ACTIONS_APP_ID}" "$(ci_check_app_id "${RULESETS_DIRECTORY}/develop.json")"
    assert_equals "main accepts ci / passed only from GitHub Actions" "${GITHUB_ACTIONS_APP_ID}" "$(ci_check_app_id "${RULESETS_DIRECTORY}/main.json")"
    assert_equals "the claude-reviewer ruleset covers develop and main" "refs/heads/develop refs/heads/main" \
        "$(jq --raw-output '.conditions.ref_name.include | join(" ")' "${CLAUDE_REVIEWER_RULESET}")"
    assert_equals "the claude-reviewer ruleset is active" "active" "$(jq --raw-output '.enforcement' "${CLAUDE_REVIEWER_RULESET}")"
    assert_equals "nobody can bypass the claude-reviewer ruleset" "0" "$(jq '.bypass_actors | length' "${CLAUDE_REVIEWER_RULESET}")"
    assert_equals "the claude-reviewer ruleset requires only the Claude reviewer check" "Claude reviewer" \
        "$(jq --raw-output '[.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context] | join(",")' "${CLAUDE_REVIEWER_RULESET}")"
    assert_equals "the claude-reviewer ruleset is not in the default run's folder" "absent" "$(path_state "${RULESETS_DIRECTORY}/claude-reviewer.json")"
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
    local major exit_code
    major="$("${node_command}" --print 'process.versions.node.split(".")[0]' 2> /dev/null || echo 0)"
    if [ "${major}" -lt "${REVIEWER_NODE_MAJOR}" ]; then
        assert_equals "Node ${REVIEWER_NODE_MAJOR} or later runs the reviewer's tests (set PARAMORPH_NODE_PATH)" "${REVIEWER_NODE_MAJOR}" "${major}"
        return
    fi
    exit_code="${EXIT_PASS}"
    (cd "${REVIEWER_DIRECTORY}" && "${node_command}" --test "tests/unit/**/*.test.ts") > "${log}" 2>&1 || exit_code="${EXIT_FAIL}"
    if [ "${exit_code}" != "${EXIT_PASS}" ]; then
        cat "${log}"
    fi
    assert_equals "the reviewer's unit tests pass" "${EXIT_PASS}" "${exit_code}"
}

main() {
    test_attribution_policy
    test_auto_merge
    test_clear_archived_plans
    test_coderabbit_config
    test_configure_github
    test_next_version
    test_policy
    test_policy_step
    test_reviewer
    test_rulesets
    test_stack_step
    test_sync_agent_file
    test_version_step
    test_workflow_scripts

    echo "${passed_count} passed, ${failed_count} failed"
    if [ "${failed_count}" -gt 0 ]; then
        exit "${EXIT_FAIL}"
    fi
}

main "$@"
