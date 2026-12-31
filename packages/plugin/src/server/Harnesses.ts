import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { HarnessKind, HarnessKindId, HarnessModel, HarnessState } from "@loft/domain/Harness";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import { Opening } from "../Opening.ts";
import type { MakerVersion } from "./HarnessMaker.ts";
import type { SetupFailed } from "./Setup.ts";

/** A program that Loft has, as it is to be on the host. */
export interface GivenProgram {
  readonly bytes: Stream.Stream<Uint8Array, SetupFailed>;
  readonly size: number;
  /** In hex. */
  readonly sha256: string;
}

/** Where a harness is. */
export interface HarnessPlace {
  /** Its host. */
  readonly environment: Environment;
  /** Its home there. It may begin with `~/`, and need not be there yet. */
  readonly folder: string;
  /** Where the program is that a person looks after; `null` for the one that Loft brings. */
  readonly program: string | null;
  /** The version that Loft brings, where a person has chosen a newer one of the maker over that of the plugin. */
  readonly version?: string | undefined;
  /**
   * Has Loft get that version itself, from a place that the plugin knows nothing of. `file` is what the program is called, and
   * it tells how much has come, from 0 to 1. Without it, it is from the maker.
   */
  readonly given?:
    | ((file: string, tell: (part: number) => void) => Effect.Effect<GivenProgram, SetupFailed, Scope.Scope>)
    | undefined;
  /** Set while that is only tried: the one before stays beside it. */
  readonly isTried?: true;
}

/** One that a person has added. */
export interface PlacedHarness extends Omit<HarnessPlace, "environment" | "isTried"> {
  /** What the IDs of its models begin with, as with a provider. */
  readonly name: string;
  readonly kind: HarnessKindId;
  /** `null` once that environment is gone. */
  readonly environment: Environment | null;
  readonly models: ReadonlyArray<HarnessModel>;
}

export interface HarnessLook {
  readonly state: Exclude<HarnessState, { readonly _tag: "Away" }>;
  /** Without them, those that it had stay. */
  readonly models?: ReadonlyArray<HarnessModel>;
}

/** A program that people sign in to themselves, and how it is asked about that. Nothing here reads what it keeps. */
export interface HarnessProgram extends HarnessKind {
  /** The program to put on PATH, its variables and the arguments to suggest, never to run. */
  readonly signIn: (place: Omit<HarnessPlace, "environment">) => {
    readonly program: string;
    readonly env: Readonly<Record<string, string>>;
    readonly args: string;
  };
  readonly look: (place: HarnessPlace) => Effect.Effect<HarnessLook, EnvironmentUnavailable>;
  /** The newest version that its maker has. Without it, nobody is offered another one than that of the plugin. */
  readonly newest?: Effect.Effect<MakerVersion, SetupFailed> | undefined;
}

/**
 * Programs of others that run agents with an account of the person's own, in an environment where they have signed in to
 * them. Their models are offered on the engine of the plugin that adds the kind.
 */
export class Harnesses extends Opening<
  Harnesses,
  HarnessProgram,
  {
    /** Those that people have added, of the kinds that run now. Ask each time. */
    readonly there: Effect.Effect<ReadonlyArray<PlacedHarness>>;
  }
>()("@loft/plugin/server/Harnesses") {}
