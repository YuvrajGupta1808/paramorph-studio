import { createInterface } from "node:readline/promises";

/** The person at the keyboard. Passed in so tests can script the answers. */
export interface Terminal {
    /**
     * Prints a question and waits for one line.
     * @param question The text to show in front of the answer.
     * @returns The answer, without spaces around it.
     */
    ask(question: string): Promise<string>;
    /** @returns True when a person can read what is printed and type an answer. */
    isInteractive(): boolean;
    /**
     * Prints a text and ends the line.
     * @param text The text.
     */
    print(text: string): void;
}

/** The real terminal on standard input and output. */
export const processTerminal: Terminal = {
    ask: async (question) => {
        const reader = createInterface({ input: process.stdin, output: process.stdout });
        try {
            return (await reader.question(question)).trim();
        } finally {
            reader.close();
        }
    },
    isInteractive: () => process.stdin.isTTY === true && process.stdout.isTTY === true,
    print: (text) => {
        process.stdout.write(`${text}\n`);
    },
};
