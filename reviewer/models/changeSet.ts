/** One changed file, counted by git between the merge base and the head commit. */
export interface ChangedFile {
    additions: number;
    deletions: number;
    isBinary: boolean;
    /** True for a submodule pin, whose code the reviewer never fetches. */
    isSubmodule: boolean;
    path: string;
    /** git's status letter: A added, D deleted, M modified, T type changed. */
    status: string;
}

/** A file read from the target branch. */
export interface TargetBranchFile {
    path: string;
    text: string;
}

/** Everything about a change that the review reads, taken from the job folder's git. */
export interface ChangeSet {
    changedFiles: ChangedFile[];
    changedLineCount: number;
    devBible: string | null;
    diff: string;
    isDiffTruncated: boolean;
    license: TargetBranchFile | null;
}
