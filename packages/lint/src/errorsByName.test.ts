import { errorsByName } from "./errorsByName.ts";
import { holds } from "./testing/holds.ts";

const STORE = "packages/server/src/credentials/OwnStore.ts";
const WHY = "// BOUNDARY: The SDK rejects with untagged errors; preserve the reason.\n";

holds("errors-by-name", errorsByName, {
  taken: [
    [STORE, 'read.pipe(Effect.catchTag("SealBroken", () => new Unreadable()));'],
    [STORE, WHY + "read.pipe(Effect.mapError(({ message }) => new Unreadable({ message })));"],
    [STORE, WHY + "Effect.mapError(read, Tool.toFailure);"],
    [STORE, "const failed = ({ message }) => new Failed({ message });\n" + WHY + "Effect.mapError(read, failed);"],
    [STORE, WHY + "Effect.ignore(client.noticeTabs({id}))"],
    [STORE, 'Effect.die(new Error("broken invariant"))'],
    [STORE, "cache.pipe(Effect.option)"],
    [STORE, "Option.mapError(() => 1);"],
    [STORE, 'import * as E from "effect/Effect"; function other(E) { E.catch(f) }'],
    [STORE, 'import { catch as recover } from "other"; recover(f);'],
    [STORE, "read.pipe(Effect.catchTags({ Gone: stop }), Effect.orDie);"],
    ["packages/server/test/support/kits/machinery.ts", "Effect.mapError(read, () => new Gone());"],
  ],
  refused: [
    [STORE, 'Stream.catchTag(read, "NotFound", missing, () => Stream.empty)'],
    [STORE, "const cases = { NotFound: missing }; read.pipe(Effect.catchTags(cases, fallback))"],
    [STORE, 'export { mapError as remap } from "effect/Effect"'],

    [STORE, "export const remap = Effect.mapError;"],
    [STORE, 'import * as fx from "effect"; const { Effect: E } = fx; E.mapError(read, () => new Gone());'],
    [STORE, 'Effect.catchTag(read, "NotFound", missing, () => Effect.void);'],
    [STORE, 'read.pipe(Effect.catchTag("NotFound", missing, () => Effect.void))'],
    [STORE, "Effect.catchTags(read, {Missing: gone}, fallback)"],
    [STORE, "read.pipe(Effect.catchTags({Missing: gone}, fallback))"],
    [STORE, "Effect.catchEager(read, recover)"],
    [STORE, "Effect.mapErrorEager(read, convert)"],

    [STORE, "read.pipe(Effect.mapError(() => new Unreadable()));"],
    [STORE, WHY + "Effect.mapError(read, () => new Unreadable());"],
    [STORE, "file.pipe(Stream.mapError(() => stopped));"],
    [
      STORE,
      "const unreadable = (error) => new Unreadable();\n" +
        WHY +
        "const user = Effect.mapError(decode(answer), unreadable);",
    ],
    [
      STORE,
      "function unreadable() { return new Unreadable(); }\n" + WHY + "Effect.mapError(decode(answer), unreadable);",
    ],
    [STORE, "Effect.mapError(read, Tool.toFailure);"],
    [STORE, 'import { Effect as E } from "effect"; read.pipe(E.catch(f));'],
    [STORE, 'import * as S from "effect/Stream"; const T=S; T["catchCause"](f);'],
    [STORE, 'import { ignoreCause as drop } from "effect/Effect"; read.pipe(drop);'],
    [STORE, 'import * as fx from "effect"; fx.Stream.catch(f);'],
    [STORE, "const { mapError: map } = Effect; map(read, f);"],
    [STORE, "const drop = Effect.ignoreCause; read.pipe(drop);"],
    [STORE, "// BOUNDARY:\nEffect.catch(f)"],
    [STORE, "Effect.option(Effect.fail(problem))"],
    [STORE, 'import * as E from "effect/Effect"; E.fail(new Error("problem"))'],
    [STORE, 'Stream.fail(new Error("problem"))'],
    [STORE, "client.request().pipe(Effect.orDie)"],
    [STORE, "Effect.orDie(rpc.request())"],
    [STORE, "Effect.tryPromise(start).pipe(Effect.option)"],
    [STORE, "Effect.ignore(Effect.tryPromise(start))"],
    [STORE, "Effect.fail(problem).pipe(Effect.ignore)"],
    [STORE, 'import {pipe, Effect as E} from "effect"; pipe(route.servers(), E.orDie)'],
    [STORE, "const f = Effect.mapError;\n" + WHY + "f((reason) => new Gone())"],
    [STORE, "Effect.catchIf(() => true, recover)"],
    [STORE, "read.pipe(Effect.mapError(f), Effect.orDie)"],
  ],
});
