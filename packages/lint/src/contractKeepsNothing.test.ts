import { contractKeepsNothing } from "./contractKeepsNothing.ts";
import { holds } from "./testing/holds.ts";

const FILE = "plugins/coding/src/contract/a.ts";

holds("contract-keeps-nothing", contractKeepsNothing, {
  taken: [
    [FILE, 'export const NAMES = new Map([["a", 1]]);'],
    [FILE, "export const isOne = (a: number) => { let b = a; b += 1; return new Set([b]); };"],
    [FILE, "export const make = () => { const seen = new Set(); return seen; };"],
    ["plugins/coding/src/server/a.ts", "const seen = new Map();"],
    ["plugins/coding/src/contract/a.test.ts", "let a = 1;"],
  ],
  refused: [
    [FILE, "let a = 1;"],
    [FILE, "export let a = 1;"],
    [FILE, "const seen = new Map<string, number>();"],
    [FILE, "export const seen = new Set();"],
    [FILE, "const lock = Semaphore.makeUnsafe(1);"],
    [FILE, "export const Shown = createContext(null);"],
    [FILE, "const ref = Effect.runSync(Ref.make(0));"],
  ],
});
