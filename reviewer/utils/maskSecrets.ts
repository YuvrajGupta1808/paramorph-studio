const MASK = "[masked secret]";

// Each pattern matches a whole secret. Sources: the token formats GitHub, AWS, Google,
// Slack, Anthropic and OpenAI publish, and the PEM header for private keys.
const SECRET_PATTERNS: readonly RegExp[] = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{35}\b/g,
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    /\bgh[opsur]_[A-Za-z0-9]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,
    /\bxox[abopr]-[A-Za-z0-9-]{10,}\b/g,
];

// A name that says "secret" followed by a quoted or bare value: the value is masked, the name kept.
const NAMED_SECRET_PATTERN =
    /\b([A-Za-z0-9_]*(?:api[_-]?key|password|passwd|secret|token)[A-Za-z0-9_]*["']?\s*[:=]\s*)(["']?)([^\s"'`,;]{6,})\2/gi;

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

/**
 * Replaces anything that looks like a secret with a fixed mask, before text leaves the machine.
 * @param text Text that may hold secrets, such as review findings quoted from a change.
 * @returns The text with every secret-looking value masked. Commit IDs are kept.
 */
export function maskSecrets(text: string): string {
    let masked = text;
    for (const pattern of SECRET_PATTERNS) {
        masked = masked.replace(pattern, MASK);
    }
    masked = masked.replace(NAMED_SECRET_PATTERN, (_whole, name: string, quote: string) => `${name}${quote}${MASK}${quote}`);
    return masked.replace(LONG_TOKEN_PATTERN, maskLongToken);
}
