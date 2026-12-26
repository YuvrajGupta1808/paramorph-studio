import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandContext } from "../../routes/commandContext.ts";
import { AppKeyStore } from "../../services/install/keychain.ts";
import { LaunchAgentControl } from "../../services/install/launchAgent.ts";
import { StateStore } from "../../services/state/stateStore.ts";
import { reviewerPathsFor } from "../../utils/reviewerPaths.ts";
import { succeed } from "../../utils/result.ts";
import { aProcessOutcome } from "./builders.ts";
import { aReviewWorld, createFileLocker, fixedClock, type FakeReviewWorld, ScriptedTerminal } from "./fakeServices.ts";

/** A command context over a fake world, with its files in a new temporary home. */
export interface FakeCommandWorld {
    context: CommandContext;
    /** Deletes the temporary home. Call it when the test ends. */
    remove: () => Promise<void>;
    terminal: ScriptedTerminal;
    world: FakeReviewWorld;
}

/** @returns A context whose GitHub, Claude and job folder are the world's fakes. */
export async function aCommandWorld(world: FakeReviewWorld = aReviewWorld()): Promise<FakeCommandWorld> {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-command-test-"));
    const paths = reviewerPathsFor(homeDirectory);
    const runProcess = async () => aProcessOutcome();
    const terminal = new ScriptedTerminal(true);
    const settings = { appId: "424242", claudePath: "/claude", gitPath: "/usr/bin/git", nodePath: "/node" };
    const context: CommandContext = {
        clock: fixedClock,
        connect: async () => succeed({ gatewayFor: () => world.gateway, reviewServicesFor: () => world.services, settings }),
        environment: {},
        gatewayForSettings: () => world.gateway,
        keyStore: new AppKeyStore(runProcess, {}),
        launchAgent: new LaunchAgentControl(runProcess, 0),
        logger: world.logger,
        paths,
        runProcess,
        sourceDirectory: "/repo/reviewer",
        stateStore: new StateStore(paths.stateFile, fixedClock),
        takeFileLock: createFileLocker(world.logger),
        terminal,
    };
    return { context, remove: () => rm(homeDirectory, { force: true, recursive: true }), terminal, world };
}
