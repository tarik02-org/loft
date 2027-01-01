import { CallId } from "@loft/domain/CallId";
import { Rejected } from "@loft/domain/error";
import { ThreadId } from "@loft/domain/Thread";
import type { BuildSource } from "@loft/domain/Update";
import { moveFolder } from "@loft/utils/moveFolder";
import * as FreeName from "@loft/utils/FreeName";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// The builds that agents have brought, each in a folder with a word on whose it is.

/** The call that has brought a build. */
export interface BuildPlace {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

const FILE = "brought.json";
export const Brought = Schema.fromJsonString(
  Schema.Struct({
    threadId: ThreadId,
    callId: CallId,
    what: Schema.String,
    /** Whether its agent knows that it runs. */
    isTold: Schema.Boolean,
    /** Whether the published version that was there is signed. */
    isOverSigned: Schema.optionalKey(Schema.Boolean),
  }),
);
const decode = Schema.decodeEffect(Brought);
const encode = Schema.encodeEffect(Brought);

type Unwritten = Effect.Error<ReturnType<FileSystem.FileSystem["makeDirectory"]>>;
export const unwritten = <A, R>(effect: Effect.Effect<A, Unwritten, R>) =>
  Effect.catchTag(
    effect,
    "PlatformError",
    ({ message }) => new Rejected({ reason: { _tag: "Unavailable" }, detail: `Couldn't save the build: ${message}` }),
  );

/** What a folder is called for: `own-build.c0ffee1`. */
export const nameOfSource = ({ branch, commit }: BuildSource): string =>
  [...(branch === null ? [] : [branch]), commit].join(".").replaceAll(/[^\w.-]/g, "-");

/** Those in one folder, each called by a name of its own. */
export const makeBroughtIn = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  /** Nothing where it is not there, or not to be read. */
  const read = <A, E>(file: string, decoded: (text: string) => Effect.Effect<A, E>) =>
    Effect.map(Effect.option(Effect.flatMap(fs.readFileString(file), decoded)), Option.getOrUndefined);
  const broughtOf = (name: string) => read(path.join(folder, name, FILE), (text) => decode(text));
  const names = Effect.orElseSucceed(fs.readDirectory(folder), (): ReadonlyArray<string> => []);
  const write = Effect.fnUntraced(function* (into: string, brought: typeof Brought.Type) {
    yield* unwritten(fs.writeFileString(path.join(into, FILE), yield* Effect.orDie(encode(brought))));
  });

  return {
    read,
    broughtOf,
    /** The one that a call has brought. */
    nameOf: Effect.fnUntraced(function* ({ threadId, callId }: BuildPlace) {
      for (const name of yield* names) {
        const brought = yield* broughtOf(name);
        if (brought?.threadId === threadId && brought.callId === callId) {
          return name;
        }
      }
      return undefined;
    }),
    /** Has what is in another folder among these, by this name or one like it. */
    take: Effect.fnUntraced(function* (
      from: string,
      {
        wanted,
        taken = [],
        ...brought
      }: typeof Brought.Type & {
        readonly wanted: string;
        readonly taken?: ReadonlyArray<string>;
      },
    ) {
      yield* write(from, brought);
      yield* unwritten(fs.makeDirectory(folder, { recursive: true }));
      const name = FreeName.among(new Set([...(yield* names), ...taken]), wanted, ".");
      yield* unwritten(
        moveFolder(from, path.join(folder, name)).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
      );
      return name;
    }),
    /** Its agent knows by now that it runs. */
    setTold: Effect.fnUntraced(function* (name: string) {
      const brought = yield* broughtOf(name);
      if (brought !== undefined && !brought.isTold) {
        yield* write(path.join(folder, name), { ...brought, isTold: true });
      }
    }),
    remove: (name: string) => Effect.ignore(fs.remove(path.join(folder, name), { recursive: true, force: true })),
  };
});
