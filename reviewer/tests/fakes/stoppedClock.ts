// Loaded before other code, it stops the clock for every timer of the process. openTestFile.ts moves it on.
import { mock } from "node:test";

mock.timers.enable({ apis: ["setTimeout"] });
