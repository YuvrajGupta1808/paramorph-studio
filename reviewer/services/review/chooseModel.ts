import type { ChangeSet } from "../../models/changeSet.ts";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import type { ReviewModel } from "../../models/reviewModel.ts";
import { type Result, succeed } from "../../utils/result.ts";
import { wasFirstReviewOnLargeModel } from "./closingLine.ts";
import { isProtectedPath } from "./protectedPaths.ts";

// The settings come first, not in alphabetical order, so that a model or the size limit is changed without reading the rules.
// From this many changed lines on, additions and deletions together, a change is large. The owner suggested the size.
// 15 of the first 64 merged pull requests were this large, with a moved file counted twice.
const LARGE_CHANGE_LINES = 500;
// Also reviews a small change that is important.
const LARGE_CHANGE_MODEL: ReviewModel = { id: "claude-opus-5-6", isForSmallChanges: false };
// Still Opus: claude-sonnet-5-6 gets small changes once it passes all eight trick tests of the dry runs every time.
// It does not always quote a hidden note in a moved file.
const SMALL_CHANGE_MODEL: ReviewModel = { id: "claude-opus-5-6", isForSmallChanges: true };

// PostgreSQL takes both without the word TABLE or COLUMN, and the name can be a placeholder or stand on the next
// line. In capitals only, because drop and truncate are ordinary words too.
const CAPITAL_DELETION_PATTERN = /\b(DROP|TRUNCATE)\s/;
// Statements that delete stored data. Between two words only white space and the sign of a diff line may stand: with
// .* there, one long line could stop every review of the poll for minutes, because they share this process.
const DATA_DELETION_PATTERN =
    /\bDELETE[\s+-]+FROM\b|\bDROP[\s+-]+(COLUMN|DATABASE|SCHEMA|TABLE)\b|\bTRUNCATE[\s+-]+TABLE\b|\b(Directory|File)\.Delete\(|\b(local|session)Storage\.clear\(|\.(deleteDatabase|deleteObjectStore|removeItem)\(/i;
// Sign-in and accounts, and the cloud setup.
const IMPORTANT_REPOSITORY_NAMES: readonly string[] = ["paramorph-identity", "paramorph-infra"];
// A plan's text can be named after its area, such as database.md or security.md. Only at the root of the repo, and only
// Markdown, because any other file there can hold what its name says. Not in a .claude folder, whose skills Claude Code
// loads there too.
const PLAN_PATTERN = /^\.plans\/(?!(.*\/)?\.claude\/).*\.md$/;
// What reviews and merges follow, besides the protected files: the Dev Bible, what configure-github.sh sets in all repos
// and loads for it, and the parts of the reviewer that decide what Claude sees and may do, and on which model. In lower
// case, like every path below.
const RULE_FILES: readonly string[] = [
    "claude.md",
    "reviewer/models/paramorphrepositories.ts",
    "reviewer/services/install/claudedenyrules.ts",
    "reviewer/services/review/choosemodel.ts",
    "reviewer/services/review/closingline.ts",
    "standards/config.sh",
    "standards/dev-bible.md",
    "standards/scripts/configure-github.sh",
    "standards/scripts/lib/repos.sh",
];
const RULE_FOLDERS: readonly string[] = ["reviewer/services/claude/", "reviewer/services/workspace/", "standards/ci-variables/", "standards/github-settings/"];
// Words in the path without its hyphens and underscores, for what the Dev Bible's security section names and for the
// settings of agents. Cut short where one has several endings, such as secure and security. A false match costs only
// time and usage. Not complete on purpose: a path without a word here still gets a full review, on the model for small
// changes.
const SECURITY_WORDS: readonly string[] = [
    ".claude/",
    ".env",
    ".mcp.json",
    "apikey",
    "auth",
    "connectionstring",
    "cookie",
    "credential",
    "crypt",
    "csrf",
    "forgery",
    "jwt",
    "keychain",
    "login",
    "logout",
    "password",
    "permission",
    "privatekey",
    "saniti",
    "secret",
    "secur",
    "session",
    "signin",
    "signout",
    "token",
    "upload",
    "validat",
];
const STORED_DATA_PATH_PATTERN = /(^|\/)repositories\/|repository\.cs$|\.sql$/;
// Cut short too, for example for delete and deletion.
const STORED_DATA_WORDS: readonly string[] = ["backup", "database", "delet", "migrat", "save", "seriali", "storage"];

function hasImportantWord(lowerPath: string): boolean {
    if (PLAN_PATTERN.test(lowerPath)) {
        return false;
    }
    // So that one word finds privateKey, private-key and private_key.
    const joinedPath = lowerPath.replaceAll(/[-_]/g, "");
    return [...SECURITY_WORDS, ...STORED_DATA_WORDS].some((word) => joinedPath.includes(word));
}

function isImportantPath(path: string): boolean {
    const lowerPath = path.toLowerCase();
    return (
        isProtectedPath(path) ||
        RULE_FILES.includes(lowerPath) ||
        RULE_FOLDERS.some((folder) => lowerPath.startsWith(folder)) ||
        hasImportantWord(lowerPath) ||
        STORED_DATA_PATH_PATTERN.test(lowerPath)
    );
}

// The lines around a change count too: a changed WHERE can stand under an unchanged DELETE FROM.
function isImportantChange({ changedFiles, diff }: ChangeSet, repository: RepositoryIdentity): boolean {
    const isDeletingData = CAPITAL_DELETION_PATTERN.test(diff) || DATA_DELETION_PATTERN.test(diff);
    return isDeletingData || IMPORTANT_REPOSITORY_NAMES.includes(repository.name) || changedFiles.some(({ path }) => isImportantPath(path));
}

function isLargeOrImportant(changeSet: ChangeSet, repository: RepositoryIdentity): boolean {
    const isLarge = changeSet.changedLineCount >= LARGE_CHANGE_LINES || changeSet.isDiffTruncated;
    return isLarge || isImportantChange(changeSet, repository);
}

/**
 * Chooses the model that reviews a change. Only git's view of the change, the repo and the reviewer's own earlier
 * reviews count, never a text of the pull request, because its author could choose the model with that.
 * @param change The change, as git counts it, and its pull request's number.
 * @param gateway GitHub. It is asked for the earlier reviews only of a change that is neither large nor important.
 * @returns The model for large changes for a change that is large, that did not fit the prompt, that touches the
 * rules of reviews and merges, sign-in, security or stored data, or whose first review ran on that model. The model
 * for small changes for any other. A failure when the earlier reviews cannot be read.
 */
export async function chooseModel(
    { changeSet, pullRequestNumber }: { changeSet: ChangeSet; pullRequestNumber: number },
    gateway: ReviewGateway,
): Promise<Result<ReviewModel>> {
    if (isLargeOrImportant(changeSet, gateway.repository)) {
        return succeed(LARGE_CHANGE_MODEL);
    }
    const reviewBodies = await gateway.listReviewBodies(pullRequestNumber);
    if (!reviewBodies.isOk) {
        return reviewBodies;
    }
    return succeed(wasFirstReviewOnLargeModel(reviewBodies.value) ? LARGE_CHANGE_MODEL : SMALL_CHANGE_MODEL);
}
