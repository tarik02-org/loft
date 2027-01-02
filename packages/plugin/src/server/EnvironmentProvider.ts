import type { EnvironmentId } from "@loft/domain/Environment";
import type { CopyRule } from "@loft/domain/FileSettings";
import type * as Machine from "@loft/domain/Machine";
import type { SaidRoom } from "@loft/domain/Room";
import type { MachineSize, MachineSpec, MostSize, ProviderId } from "@loft/domain/Template";
import type { Vitals } from "@loft/domain/Vitals";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";

import type { HostClosed, HostPort, PortClosed, PortConnection } from "./PortConnection.ts";

/**
 * - `Unavailable`: it does not answer now, and may later.
 * - `Refused`: it will say the same again, as for an image that does not exist.
 * - `Missing`: it does not have the machine.
 */
export class ProviderError extends Schema.TaggedError<ProviderError>()("ProviderError", {
  reason: Schema.Literals(["Unavailable", "Refused", "Missing"]),
  /** Shown to people and agents. */
  detail: Schema.String,
  /** For the log, if it comes of another failure. */
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** For a provider that cannot answer because of something else, and has nothing to add to what that says. */
export const unavailableBy = (error: { readonly message: string }): ProviderError =>
  new ProviderError({ reason: "Unavailable", detail: error.message, cause: error });

/** The provider's own name for a machine. */
export type MachineRef = string;

export interface SeenMachine {
  readonly ref: MachineRef;
  /** What it was made with. */
  readonly label: EnvironmentId;
  readonly state: "hot" | "cold";
  /** How much of its disk it takes there, in bytes, where that is known without a search. */
  readonly takes?: number;
  /** How much room it needs beside that to wake, in bytes. Without it, as much as it takes. */
  readonly toWake?: number;
}

/** A login for a registry. */
export interface RegistryAccess {
  readonly user: string;
  readonly token: Redacted.Redacted;
}

export interface CreateMachine extends Pick<MachineSpec, "image">, MachineSize {
  /** Finds the machine again when its making was cut off before its name was known. */
  readonly label: EnvironmentId;
  /** For the registry of the image. Without it, that is asked as nobody. It is kept nowhere. */
  readonly access?: RegistryAccess | undefined;
  /**
   * The provider stops the machine after that time without a connection, in case Loft is not there any more to do it.
   * It is longer than what Loft waits itself.
   */
  readonly abandonedAfter: Duration.Duration;
}

/** Gets what a program prints, in order. */
export interface OnPrinted {
  readonly stdout: (bytes: Uint8Array) => void;
  readonly stderr: (bytes: Uint8Array) => void;
}

/** What runs without a shell, and where. */
export interface ProgramStart {
  readonly argv: ReadonlyArray<string>;
  /** The folder to run it in; one that is no full path starts at the home folder, which it is without one. */
  readonly cwd?: string;
  /** Beside the variables there are. */
  readonly env?: Readonly<Record<string, string>>;
}

/** A program with plain pipes. Closing its scope ends it. */
export interface Program<E = ProviderError> {
  readonly write: (bytes: Uint8Array) => Effect.Effect<void>;
  readonly closeInput: Effect.Effect<void>;
  /** Its exit code, once all it printed was handed over. */
  readonly exited: Effect.Effect<number, E>;
}

/** Runs a program until it ends, and answers with its exit code. It is ended if that takes too long. */
export const runToEnd = <E, OpenError, R, Late>(
  open: Effect.Effect<Program<E>, OpenError, R>,
  options: {
    /** What it reads; nothing without it. */
    readonly input?: Uint8Array | undefined;
    readonly timeout: Duration.Duration;
    /** What is said if it takes longer than that. */
    readonly late: (time: string) => Late;
  },
): Effect.Effect<number, E | OpenError | Late, Exclude<R, Scope.Scope>> =>
  Effect.gen(function* () {
    const program = yield* open;
    if (options.input !== undefined) {
      yield* program.write(options.input);
    }
    yield* program.closeInput;
    return yield* program.exited;
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: options.timeout,
      orElse: () => Effect.fail(options.late(Duration.format(options.timeout))),
    }),
  );

/** Puts together the text that a program prints: all of it, or so many characters from its start or its end. */
export function printedText({ most = Infinity, from = "start" }: { most?: number; from?: "start" | "end" } = {}) {
  const decoder = new TextDecoder();
  let [text, isCut] = ["", false];
  const add = (more: string) => {
    isCut ||= text.length + more.length > most;
    const all = text + more;
    text = from === "end" ? all.slice(Math.max(0, all.length - most)) : all.slice(0, most);
  };
  return {
    take: (bytes: Uint8Array) => {
      add(decoder.decode(bytes, { stream: true }));
    },
    /** Once it has ended. */
    whole: () => {
      add(decoder.decode());
      return { text, isCut };
    },
  };
}

/** What machines that are awake may have together. Without a number there is no such limit. */
export interface AwakeLimits {
  /** How many. A person may have one more all the same, as with `usualMemoryMb`. */
  readonly sandboxes?: number;
  /** A person has set this and the next, or the provider goes by it: nobody has more. */
  readonly cpus?: number;
  readonly memoryMb?: number;
  /** Where nobody has said how much memory. One that is alone may have more. */
  readonly usualMemoryMb?: number;
}

/**
 * Makes the machines that are behind environments. It decides nothing by itself: when they sleep and end is Loft's to
 * say, and so is all that is done in them.
 */
export interface EnvironmentProvider {
  /**
   * The plugin's own ID, or one that begins with it, as `microsandbox:<id>`, where it has several. The same after a
   * restart: environments remember it.
   */
  readonly id: ProviderId;
  /** For people. */
  readonly name: string;
  readonly can: Machine.Abilities;
  /**
   * Why it does not answer now, for people and agents. Until another one takes its place, nothing is asked of it but
   * `destroy`, and for its machines time stands still.
   */
  readonly away?: string;
  /** An initial away registration that expects its program to call back after Loft starts. */
  readonly connecting?: boolean;
  /** What a person lets one machine have there, if they can say so. Loft makes none that is larger. */
  readonly most?: MostSize;
  /** What those that are awake there may have together. Loft counts them, by what it has asked for itself. */
  readonly together?: AwakeLimits;
  /** That commands can work with keys is Loft's own doing, whoever made the machine. */
  readonly gives: ReadonlyArray<Exclude<Machine.CredentialWay, "agent">>;
  /**
   * What becomes of files that agents show from its machines, unless a template says otherwise. They are always copied
   * without it, as machines end; one whose machines last can leave large files there.
   */
  readonly copies?: CopyRule;
  /** Returns once it runs. */
  readonly create: (machine: CreateMachine) => Effect.Effect<MachineRef, ProviderError>;
  /** Of one that sleeps; nothing if it runs. */
  readonly start: (ref: MachineRef) => Effect.Effect<void, ProviderError>;
  /** Puts it to sleep, and answers what it could keep this time. Never asked of one that can keep nothing. */
  readonly cool: (ref: MachineRef) => Effect.Effect<"programs" | "disk", ProviderError>;
  /**
   * Ends all programs in one that is awake and is to go into the archive, which would take its memory and its disk from
   * that. Without it, only Loft's own terminals there are ended.
   */
  readonly endPrograms?: (ref: MachineRef) => Effect.Effect<void, ProviderError>;
  /**
   * Makes one larger or smaller, also while it sleeps, and answers what that has cost: `restart` if all that runs in it has
   * ended, or will as it wakes. With `ask`, or where it costs more than it `may`, it changes nothing and only answers.
   * Asked of a provider that `can` do that, and for these parts alone. What it cannot do is `Refused`.
   */
  readonly resize?: (
    ref: MachineRef,
    size: Partial<MachineSize>,
    may: Machine.ResizeMachine["may"],
  ) => Effect.Effect<Machine.ResizeCost, ProviderError>;
  /** With all that is left of it; nothing if there is none. */
  readonly destroy: (ref: MachineRef) => Effect.Effect<void, ProviderError>;
  /** All that have a label of this Loft, also those it forgot. */
  readonly list: Effect.Effect<ReadonlyArray<SeenMachine>, ProviderError>;
  /** Runs a program without a shell in one that is awake, whose bytes pass unchanged. All else goes through this. */
  readonly open: (
    ref: MachineRef,
    argv: ReadonlyArray<string>,
    on: OnPrinted,
  ) => Effect.Effect<Program, ProviderError, Scope.Scope>;
  /** How what it makes them on does. Nothing where that is nobody's to look after. */
  readonly measure?: Effect.Effect<Vitals, ProviderError>;
  /**
   * How much of its disk is to stay free: Loft archives machines that sleep for that, the last disk of `measure` being the one
   * that they are on. Without it nobody makes room, and neither where it says no `bytes`.
   */
  readonly keepsFree?: Pick<SaidRoom, "belowGb" | "untilGb">;
  /**
   * Connects to a port of one that is awake, from inside of it, until the scope closes. Without it nobody reaches them, so
   * browsers do not either.
   */
  readonly connect?: (
    ref: MachineRef,
    port: number,
  ) => Effect.Effect<PortConnection, PortClosed | ProviderError, Scope.Scope>;
  /** The same to another host, from inside of it, which looks up the name itself. */
  readonly reach?: (
    ref: MachineRef,
    to: HostPort,
  ) => Effect.Effect<PortConnection, HostClosed | ProviderError, Scope.Scope>;
}
