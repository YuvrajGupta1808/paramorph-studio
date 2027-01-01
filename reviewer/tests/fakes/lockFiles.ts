/** @returns The entry of a package from the official registry, unless overridden. */
export function aPackageEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { integrity: `sha512-${"A".repeat(86)}==`, resolved: "https://registry.npmjs.org/tool/-/tool-1.0.0.tgz", version: "1.0.0", ...overrides };
}

/** @returns An npm lock file with these entries, as text. */
export function aLockFile(packages: Record<string, unknown>): string {
    return JSON.stringify({ lockfileVersion: 3, name: "app", packages });
}
