import type { Harness, HarnessKind, SaveHarness } from "@loft/domain/Harness";
import { ask } from "@loft/plugin/host/ask";
import { skipToken, useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

type HarnessFilesAsked = Parameters<(typeof loft)["harnesses.files"]>[0];
export const harnessFiles = (asked: HarnessFilesAsked) => ask(loft["harnesses.files"](asked));

const NO_KINDS: ReadonlyArray<HarnessKind> = [];

/** Programs that one can sign in to, as far as their plugins are turned on. */
export const useHarnessKinds = () =>
  useQuery({ ...toldBy([...KEYS.providers, "kinds"]), queryFn: () => ask(loft["harnesses.kinds"]()) }).data ?? NO_KINDS;

export const useSaveHarness = () =>
  useChange((harness: SaveHarness) => loft["harnesses.save"](harness), { reads: [KEYS.providers, KEYS.models] });

/** What the newest release of a repository has for a host, once both are known. */
export const useHarnessFiles = (asked: HarnessFilesAsked | undefined) =>
  useQuery({
    enabled: asked !== undefined,
    queryKey: ["harness-files", asked],
    queryFn: asked === undefined ? skipToken : () => harnessFiles(asked),
    // It is asked for as somebody types, and what is wrong with it does not go by itself.
    retry: false,
  });

export const useRemoveHarness = () =>
  useChange((name: Harness["name"]) => loft["harnesses.remove"]({ name }), {
    reads: [KEYS.providers, KEYS.models],
  });

/** Has the line that signs in run on its host, and answers with the terminal. */
export const useSignInTo = () =>
  useChange((name: Harness["name"]) => loft["harnesses.signIn"]({ name }), { reads: [] });

export const useEndSignInTo = () =>
  useChange((name: Harness["name"]) => loft["harnesses.endSignIn"]({ name }), { reads: [] });

/** While somebody may be signing in to it right now, or its program is on its way. */
const OFTEN = 5000;
export const isAskedOften = (state: Harness["state"]): boolean =>
  state?._tag === "SignedOut" || state?._tag === "Missing" || state?._tag === "Getting";

/** Asks the program how it does, as long as this is looked at and it is on. What it said is in the list of all. */
export const useHarnessLook = (name: Harness["name"], isOn: boolean) =>
  useQuery({
    enabled: isOn,
    queryKey: ["harness-look", name],
    queryFn: () => ask(loft["harnesses.look"]({ name })),
    refetchInterval: ({ state: { data } }) => (isAskedOften(data?.state ?? null) ? OFTEN : false),
  });
