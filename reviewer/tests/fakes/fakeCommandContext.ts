import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RepositoryIdentity } from "../../models/repositoryIdentity.ts";
import type { CommandContext } from "../../routes/commandContext.ts";
import { AppKeyStore } from "../../services/install/keychain.ts";
import { LaunchAgentControl } from "../../services/install/launchAgent.ts";
import { reviewerPathsFor } from "../../utils/reviewerPaths.ts";
import { succeed } from "../../utils/result.ts";
import { aProcessOutcome } from "./builders.ts";
import { aReviewWorld, aStateStore, createFileLocker, fixedClock, type FakeReviewWorld, ScriptedTerminal, waitForever } from "./fakeServices.ts";

/** A command context over a fake world, with its files in a new temporary home. */
export interface FakeCommandWorld {
    context: CommandContext;
    /** The name of each repo that a command asked GitHub's gateway for, in order. */
    openedRepositories: string[];
    /** Deletes the temporary home. Call it when the test ends. */
    remove: () => Promise<void>;
    terminal: ScriptedTerminal;
    world: FakeReviewWorld;
}

/** @returns A context whose GitHub, Claude and job folder are the world's fakes. */
export async function aCommandWorld(world: FakeReviewWorld = aReviewWorld()): Promise<FakeCommandWorld> {
    const homeDirectory = await mkdtemp(join(tmpdir(), "reviewer-command-test-"));
    const paths = reviewerPathsFor(homeDirectory);
    const openedRepositories: string[] = [];
    const gatewayFor = ({ name }: RepositoryIdentity) => {
        openedRepositories.push(name);
        return world.gateway;
    };
    const runProcess = async () => aProcessOutcome();
    const terminal = new ScriptedTerminal(true);
    const settings = { appId: "424242", claudePath: "/claude", gitPath: "/usr/bin/git", nodePath: "/node" };
    const context: CommandContext = {
        clock: fixedClock,
        connect: async () => succeed({ gatewayFor, reviewServicesFor: () => world.services, settings }),
        environment: {},
        gatewayForSettings: () => world.gateway,
        keyStore: new AppKeyStore(runProcess, {}),
        launchAgent: new LaunchAgentControl(runProcess, 0, async () => {}),
        logger: world.logger,
        paths,
        runProcess,
        sleep: waitForever,
        sourceDirectory: "/repo/reviewer",
        stateStore: aStateStore(paths.stateFile, paths.stateLockFile),
        takeFileLock: createFileLocker(world.logger),
        terminal,
    };
    return { context, openedRepositories, remove: () => rm(homeDirectory, { force: true, recursive: true }), terminal, world };
}
