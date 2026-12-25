import { createInterface } from "node:readline/promises";

/** The person at the keyboard. Passed in so tests can script the answers. */
export interface Terminal {
    ask(question: string): Promise<string>;
    isInteractive(): boolean;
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
