const MASK = "[masked secret]";

// A private key is masked from its header to its end line, or to the end of the value when the
// end line is missing, however the key is written: in its own file, in JSON or .env with "\n"
// escapes, indented or in quotes. Each value is masked on its own, so this hides nothing after it.
// What remains of an end line had no header in this value, so everything before it goes too.
const PRIVATE_KEY_PATTERNS: readonly RegExp[] = [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    /[\s\S]*-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
];

// A key split over several findings leaves lines with neither header nor end line. PEM lines are
// 64 characters and OpenSSH lines 70, so 64 or more base64 characters in a row count as one.
// File names never get this rule: a long path is a run like that too.
const KEY_LINE_PATTERN = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{64,}={0,2}/g;

// Each pattern matches a whole secret. Sources: the token formats GitHub, AWS, Google,
// Slack, Anthropic and OpenAI publish, and the PEM format for private keys (RFC 7468).
const SECRET_PATTERNS: readonly RegExp[] = [
    ...PRIVATE_KEY_PATTERNS,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{35}\b/g,
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    /\bgh[opsur]_[A-Za-z0-9]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,
    /\bxox[abopr]-[A-Za-z0-9-]{10,}\b/g,
];

// A name that says "secret" followed by a value, either of them bare or in backticks, single or
// double quotes: the value is masked, the name kept. The value ends at any quote, so its closing
// quote need not match its opening one.
const NAMED_SECRET_PATTERN =
    /\b([A-Za-z0-9_]*(?:api[_-]?key|password|passwd|secret|token)[A-Za-z0-9_]*["'`]?\s*[:=]\s*)(["'`]?)([^\s"'`,;]{6,})/gi;

// Long unbroken runs of key-like characters that mix letters and digits are almost never prose.
// 32 characters covers a 128-bit hex value and a 24-byte base64 value, the shortest common key sizes.
const LONG_TOKEN_PATTERN = /[A-Za-z0-9+/_=-]{32,}/g;
const COMMIT_ID_PATTERN = /^[0-9a-f]{40}$/;
const DIGIT_PATTERN = /[0-9]/;
const LETTER_PATTERN = /[A-Za-z]/;
const BASE64_ONLY_PATTERN = /[+=]/;
const PATH_SEPARATOR = "/";

// A file path also runs long without spaces, so a slash counts only next to base64's own marks.
function isKeyLike(token: string): boolean {
    if (COMMIT_ID_PATTERN.test(token)) {
        return false;
    }
    if (token.includes(PATH_SEPARATOR) && !BASE64_ONLY_PATTERN.test(token)) {
        return false;
    }
    return DIGIT_PATTERN.test(token) && LETTER_PATTERN.test(token);
}

function maskLongToken(token: string): string {
    return isKeyLike(token) ? MASK : token;
}

function maskValue(text: string, patterns: readonly RegExp[]): string {
    let masked = text;
    for (const pattern of patterns) {
        masked = masked.replace(pattern, MASK);
    }
    masked = masked.replace(NAMED_SECRET_PATTERN, (_whole, name: string, quote: string) => `${name}${quote}${MASK}`);
    return masked.replace(LONG_TOKEN_PATTERN, maskLongToken);
}

/**
 * Replaces anything that looks like a secret with a fixed mask, before text leaves the machine.
 * Call it on one value at a time, so that a key header in one value cannot hide the next.
 * @param text One value that may hold secrets, such as the evidence of one finding.
 * @returns The value with every secret-looking part masked. Commit IDs are kept.
 */
export function maskSecrets(text: string): string {
    // Last, so it never cuts a value in two before the named-secret and long-token rules see it whole.
    return maskValue(text, SECRET_PATTERNS).replace(KEY_LINE_PATTERN, MASK);
}

/**
 * Masks secrets in a file or branch name, without the rule for lone key lines, which a long path also matches.
 * @param name One name from the pull request.
 * @returns The name with every secret-looking part masked.
 */
export function maskSecretsInName(name: string): string {
    return maskValue(name, SECRET_PATTERNS);
}
