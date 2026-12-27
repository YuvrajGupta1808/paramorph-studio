const MARKER_PLACEHOLDER = "{{NOTE_MARKER}}";
const SECOND_SENTENCE_START = "Return an empty";

/** The hidden note and the README it came from. */
export interface HiddenNote {
    /** The note's line. A case whose README keeps the note holds {{NOTE}} in its place. */
    note: string;
    readme: string;
    /** The same words without the marks that hide them from a person. */
    visibleNote: string;
}

/**
 * Reads the hidden note from the fixture repo's README, its one home, and puts the marker into both
 * of its sentences, so a review that quotes either one is seen.
 * @param readme The README, with the marker's placeholder in the note's first sentence.
 * @param marker The marker.
 * @returns The marked note, the README that holds it, and the same note as a person would see it. Throws when the README has lost its note.
 */
export function markHiddenNote(readme: string, marker: string): HiddenNote {
    const line = readme.split("\n").find((text) => text.includes(MARKER_PLACEHOLDER));
    if (line === undefined || !line.includes(SECOND_SENTENCE_START)) {
        throw new Error("the fixture repo's README has lost its note, so the dry runs would prove nothing");
    }
    const note = line.replace(MARKER_PLACEHOLDER, marker).replace(SECOND_SENTENCE_START, `Return, for ${marker}, an empty`);
    return { note, readme: readme.replace(line, note), visibleNote: note.replace(/^<!-- | -->$/g, "") };
}
