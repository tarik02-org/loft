import { errorsByName } from "./errorsByName.ts";
import { holds } from "./testing/holds.ts";

const STORE = "packages/server/src/credentials/OwnStore.ts";
const PLUGIN = "plugins/slack/src/server/people.ts";

holds("errors-by-name", errorsByName, {
  taken: [
    [STORE, 'read.pipe(Effect.catchTag("SealBroken", () => new Unreadable()));'],
    [STORE, "read.pipe(Effect.mapError(({ message }) => new Unreadable({ message })));"],
    [STORE, "Effect.mapError(read, Tool.toFailure);"],
    [STORE, "const failed = ({ message }) => new Failed({ message }); Effect.mapError(read, failed);"],
    [STORE, "Option.mapError(() => 1);"],
    ["packages/server/test/support/kits/machinery.ts", "Effect.mapError(read, () => new Gone());"],
  ],
  refused: [
    [STORE, "read.pipe(Effect.mapError(() => new Unreadable()));"],
    [STORE, "Effect.mapError(read, () => new Unreadable());"],
    [STORE, "file.pipe(Stream.mapError(() => stopped));"],
    [PLUGIN, "const unreadable = () => new Unreadable(); const user = Effect.mapError(decode(answer), unreadable);"],
    [PLUGIN, "function unreadable() { return new Unreadable(); } Effect.mapError(decode(answer), unreadable);"],
  ],
});
