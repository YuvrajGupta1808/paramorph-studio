import { COMMAND_NAME } from "../utils/reviewerPaths.ts";
import { acceptCommand } from "./acceptCommand.ts";
import { type Command, type CommandContext, EXIT_CODES } from "./commandContext.ts";
import { pauseCommand, resumeCommand } from "./pauseCommands.ts";
import { pollCommand } from "./pollCommand.ts";
import { reviewCommand } from "./reviewCommand.ts";
import { setupCommand } from "./setupCommand.ts";
import { statusCommand } from "./statusCommand.ts";
import { waitingCommand } from "./waitingCommand.ts";

const COMMANDS: Readonly<Record<string, Command>> = {
    accept: acceptCommand,
    pause: pauseCommand,
    poll: pollCommand,
    resume: resumeCommand,
    review: reviewCommand,
    setup: setupCommand,
    status: statusCommand,
    waiting: waitingCommand,
};

function buildUsageText(): string {
    const lines = Object.values(COMMANDS).map((command) => `  ${command.usage}`);
    return `Usage: ${COMMAND_NAME} <command>\n${lines.join("\n")}`;
}

/**
 * Runs the command named first on the command line.
 * @param commandLine The arguments after the program's name.
 * @param context What commands can use.
 * @returns The exit code. An unknown command, or an argument for a command that takes none, runs nothing and gives the usage code.
 */
export async function runCommand(commandLine: readonly string[], context: CommandContext): Promise<number> {
    const [name = "", ...commandArguments] = commandLine;
    const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
    if (command === undefined) {
        context.terminal.print(buildUsageText());
        return EXIT_CODES.usage;
    }
    // A usage that is only the name says that the command takes no arguments. The others check their own.
    const [unknownArgument] = commandArguments;
    if (command.usage === name && unknownArgument !== undefined) {
        context.terminal.print(`unknown argument '${unknownArgument}'. Usage: ${command.usage}`);
        return EXIT_CODES.usage;
    }
    return command.run(commandArguments, context);
}
