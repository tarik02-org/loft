import { Harness } from "@loft/domain/Harness";
import type { HarnessModel, HarnessState } from "@loft/domain/Harness";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as SqlError from "effect/sql/SqlError";

export const StoredHarness = Schema.Struct({
  ...Struct.omit(Harness.fields, ["hasPlugin"]),
  /** The version that a person has chosen over the one that Loft brings. It holds until Loft brings a newer one. */
  chosen: Schema.NullOr(Schema.String),
});
export type StoredHarness = typeof StoredHarness.Type;

/** The table `harnesses`. Its names are those of providers too: whoever writes one has locked that table. */
export class HarnessStore extends Context.Service<
  HarnessStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<StoredHarness>, SqlError.SqlError>;
    /** The same without those that cannot be read, which are said in the log. */
    readonly list: Effect.Effect<ReadonlyArray<StoredHarness>, SqlError.SqlError>;
    readonly has: (name: string) => Effect.Effect<boolean, SqlError.SqlError>;
    /**
     * In place of the one that has this name, whose state is not known any more. `chosen` is for a new one, or one whose
     * program is elsewhere or from elsewhere now: else the version that it has stays.
     */
    readonly save: (harness: Omit<StoredHarness, "state" | "models">) => Effect.Effect<void, SqlError.SqlError>;
    /** What it said as it was asked there: one that is somewhere else by now is left as it is, and so is one that said the same before. */
    readonly say: (
      asked: Pick<StoredHarness, "name" | "environmentId" | "folder" | "program">,
      said: { readonly state: HarnessState; readonly models: ReadonlyArray<HarnessModel> },
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** Has it be of this version from now on, if it is still there. */
    readonly choose: (
      asked: Pick<StoredHarness, "name" | "environmentId" | "folder">,
      version: string,
    ) => Effect.Effect<void, SqlError.SqlError>;
    /** With how it looks. */
    readonly remove: (name: string) => Effect.Effect<void, SqlError.SqlError>;
  }
>()("@loft/server/providers/HarnessStore") {}
