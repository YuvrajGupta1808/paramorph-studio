/** What a finding can be about. A review shows the name as it stands here. */
export const FINDING_CATEGORIES = [
    "Alphabetization",
    "Constants",
    "Doc blocks",
    "Documentation",
    "Logic",
    "Method length",
    "Naming",
    "Null safety",
    "Prohibited patterns",
    "Security",
    "Shared component",
    "Structure",
    "Style",
    "Tests",
    "Variable placement",
    "Visibility",
] as const;

/** One of FINDING_CATEGORIES. */
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

/**
 * How much a finding matters. Critical means real impact, warning means that the change is not
 * correct, and suggestion means a slight improvement. Only plain code turns findings into a result.
 */
export type FindingSeverity = "critical" | "suggestion" | "warning";

/** One problem Claude found in the change. */
export interface Finding {
    category: FindingCategory;
    /** A changed file, or null for the title, the description or the change as a whole. */
    file: string | null;
    /** The smallest change that solves it. */
    fix: string;
    /** What is wrong and what it leads to. */
    issue: string;
    /** A line in the head commit, or in the old file when the file was deleted. Null without a file or a single line. */
    line: number | null;
    /** The Dev Bible line the change breaks, or null when it breaks none. */
    rule: string | null;
    severity: FindingSeverity;
    /** The problem in one short sentence. */
    title: string;
}

/** Something Claude could not judge, so a person has to. */
export interface UnjudgedArea {
    file: string | null;
    reason: string;
}

/** Everything Claude reports for one review. It holds no verdict. */
export interface ReviewFindings {
    findings: Finding[];
    notJudged: UnjudgedArea[];
}
