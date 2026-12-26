/**
 * How much a finding matters. Critical means real impact, warning means that the change is not
 * correct, and suggestion means a slight improvement. Only plain code turns findings into a result.
 */
export type FindingSeverity = "critical" | "suggestion" | "warning";

/** One problem Claude found in the change. */
export interface Finding {
    evidence: string;
    file: string;
    line: number;
    rule: string;
    severity: FindingSeverity;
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
