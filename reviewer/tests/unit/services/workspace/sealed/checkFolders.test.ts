import assert from "node:assert/strict";
import { test } from "node:test";
import { type CheckFolder, CheckFolders } from "../../../../../services/workspace/sealed/checkFolders.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

const SHARED_FOLDERS = ["/dev/mqueue", "/dev/shm", "/tmp"];

async function openFolder(folders: CheckFolders, copyName: string | null = null): Promise<CheckFolder> {
    const folder = await folders.open(copyName);
    return folder.isOk ? folder.value : assert.fail(folder.error.message);
}

test("each check gets a folder of its own, with a home and a temporary folder", async () => {
    const folders = new CheckFolders(new FakeContainer().openMachine());

    const opened = [await openFolder(folders), await openFolder(folders)];

    assert.deepEqual(opened, [
        { homeFolder: "/work/checks/1/home", path: "/work/checks/1", temporaryFolder: "/work/checks/1/temporary", treeFolder: "/work/checks/1/tree" },
        { homeFolder: "/work/checks/2/home", path: "/work/checks/2", temporaryFolder: "/work/checks/2/temporary", treeFolder: "/work/checks/2/tree" },
    ]);
});

test("the user of the change copies the clean copy, so that it owns only the new one", async () => {
    const container = new FakeContainer();

    await openFolder(new CheckFolders(container.openMachine()), "head");

    const copy = container.commands.at(-1);
    assert.equal(copy?.user, "1001:1001");
    assert.deepEqual(copy?.command.slice(-2), ["/work/clean/head", "/work/checks/1/tree"]);
});

test("a command of a check runs as the user of the change, in the folder of the check", async () => {
    const container = new FakeContainer();
    const folders = new CheckFolders(container.openMachine());
    const folder = await openFolder(folders);

    await folders.run(folder, { command: ["node", "test.js"], environment: { NODE_ENV: "test" }, limitSeconds: 60 });

    const ran = container.commands.at(-1);
    assert.deepEqual({ user: ran?.user, workingDirectory: ran?.workingDirectory }, { user: "1001:1001", workingDirectory: "/work/checks/1/tree" });
    assert.deepEqual([ran?.environment.HOME, ran?.environment.TMPDIR, ran?.environment.NODE_ENV], ["/work/checks/1/home", "/work/checks/1/temporary", "test"]);
});

test("closing a check empties its folder and every shared one, and the reviewer's user looks for itself", async () => {
    const container = new FakeContainer();
    const folders = new CheckFolders(container.openMachine());
    const folder = await openFolder(folders);

    const closed = await folders.close(folder);

    const steps = container.commands.slice(-2).map(({ command, user }) => ({ folders: command.slice(4), user }));
    assert.equal(closed.isOk, true);
    assert.deepEqual(steps, [
        { folders: ["/work/checks/1", ...SHARED_FOLDERS], user: "1001:1001" },
        { folders: ["/work/checks/1", ...SHARED_FOLDERS], user: "1000:1000" },
    ]);
});

for (const user of ["1001:1001", "1000:1000"]) {
    test(`a check that cannot be emptied is reported when user ${user} says so`, async () => {
        const container = new FakeContainer();
        const folders = new CheckFolders(container.openMachine());
        const folder = await openFolder(folders);
        container.answerCommand = (command) => (command.user === user ? { exitCode: 1 } : undefined);

        const closed = await folders.close(folder);

        assert.equal(!closed.isOk && closed.error.category, "unavailable");
    });
}

test("a folder that cannot be made is reported", async () => {
    const container = new FakeContainer();
    container.answerCommand = () => ({ exitCode: 1 });

    const folder = await new CheckFolders(container.openMachine()).open("head");

    assert.equal(!folder.isOk && folder.error.category, "unavailable");
    assert.equal(container.commands.length, 1);
});
