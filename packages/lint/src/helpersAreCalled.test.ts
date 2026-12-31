import { helpersAreCalled } from "./helpersAreCalled.ts";
import { holds } from "./testing/holds.ts";

holds("helpers-are-called", helpersAreCalled, {
  taken: [
    ["packages/server/test/a.test.ts", "const machine = await forFile(makeMachine);"],
    ["packages/server/test/support/kits/a.ts", "export const endMachines = () => beforeAll(() => clear());"],
    ["packages/server/test/support/kits/a.ts", "export const hasProgram = await look();"],
    ["packages/domain/src/testing/forFile.ts", "export function forFile() { beforeAll(() => close()); }"],
  ],
  refused: [
    ["packages/server/test/support/kits/a.ts", "export const machine = await forFile(makeMachine);"],
    ["packages/server/test/support/kits/a.ts", "beforeAll(() => clear());"],
    ["packages/mcp/src/testing/a.ts", "afterEach(() => clear());"],
  ],
});
