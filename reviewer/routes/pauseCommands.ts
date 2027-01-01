import { type Command, type CommandContext, EXIT_CODES } from "./commandContext.ts";

async function setPaused(context: CommandContext, isPaused: boolean): Promise<number> {
    const state = await context.stateStore.update((current) => ({ ...current, isPaused }));
    if (!state.isOk) {
        context.terminal.print(state.error.message);
        return EXIT_CODES.failure;
    }
    context.terminal.print(isPaused ? "Paused: no new review starts until resume, and running reviews finish. review and accept still work." : "Resumed: the next poll reviews as usual.");
    return EXIT_CODES.success;
}

/** pause: polls start no review until resume. */
export const pauseCommand: Command = {
    run: (_commandArguments, context) => setPaused(context, true),
    usage: "pause",
};

/** resume: polls review again. */
export const resumeCommand: Command = {
    run: (_commandArguments, context) => setPaused(context, false),
    usage: "resume",
};
