import type { ByHandId } from "@loft/domain/ByHand";
import type { AttachmentId } from "@loft/domain/Attachment";
import type { CredentialRef } from "@loft/domain/Credential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import type { LevelChoice } from "@loft/domain/Level";
import type { GiveTag, MayAskId, SaveMayAsk, TakeTag } from "@loft/domain/MayAsk";
import type { Thing } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type * as Request from "@loft/domain/Request";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { queryOptions, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

const ofThread = (threadId: Thread.ThreadId) =>
  queryOptions({
    ...toldBy([...KEYS.requests, threadId]),
    queryFn: () => ask(loft["requests.ofThread"]({ threadId })),
  });

/** Those of a thread and its subagents, also when they were answered; nothing until they are known. */
export const useThreadRequests = (threadId: Thread.ThreadId): ReadonlyArray<Request.Request> | undefined =>
  useQuery(ofThread(threadId)).data;

/** Ends once those of a thread are here as they are now, or cannot be had. */
export const readRequests = (threadId: Thread.ThreadId): Effect.Effect<void> =>
  // BOUNDARY: Opening a thread waits for this attempt, not for success. React Query keeps the error.
  Effect.ignore(Effect.tryPromise(() => queryClient.fetchQuery(ofThread(threadId))));

export interface GivenAnswer {
  readonly answer: Request.Answer;
  readonly level?: LevelChoice;
  /** Of the files that go with it. */
  readonly attachmentIds?: ReadonlyArray<AttachmentId>;
  /** What the agent gets with it. */
  readonly credentials?: ReadonlyArray<SentCredential>;
}

/** Of all places that have some. */
const SETTINGS = [KEYS.settings, KEYS.zones, KEYS.projects];

export const useAnswer = (requestId: Request.RequestId) =>
  useChange(
    ({ attachmentIds = [], credentials = [], ...given }: GivenAnswer) =>
      loft["requests.answer"]({ requestId, ...given, attachmentIds, credentials }).pipe(
        // It may also be a file that goes with it.
        Effect.catchReason("NotFound", "Request", () =>
          Effect.die(new Error("The agent is no longer waiting for an answer")),
        ),
      ),
    // A new one may be in the keychain by now, and the thread has it.
    {
      reads: (_, { level, answer }) => [
        KEYS.requests,
        KEYS.keychain,
        KEYS.givenSecrets,
        KEYS.levels,
        // What an agent had proposed.
        ...(answer._tag === "Changed" ? SETTINGS : []),
        ...(level?.hideOriginal !== undefined || level?.makeDefault ? [KEYS.settings] : []),
      ],
    },
  );

/** Takes back a change that an agent had proposed. */
export const useUndo = () =>
  useChange((requestId: Request.RequestId) => loft["requests.undo"]({ requestId }), {
    reads: [KEYS.requests, ...SETTINGS],
  });

/** That the person is there, where they see one. */
export const useHold = () =>
  useChange((requestId: Request.RequestId) => loft["requests.hold"]({ requestId }), { reads: [] });

const NONE_BEFORE: ReadonlyArray<CredentialRef> = [];

/** What was given to agents before who asked for the same. */
export const useGivenBefore = (requestId: Request.RequestId): ReadonlyArray<CredentialRef> =>
  useQuery({
    ...toldBy([...KEYS.requests, "given before", requestId]),
    queryFn: () => ask(loft["requests.givenBefore"]({ requestId })),
  }).data ?? NONE_BEFORE;

export const useSaidByHand = (isWanted = true) =>
  useQuery({ ...toldBy(KEYS.byHand), queryFn: () => ask(loft["requests.byHand"]()), enabled: isWanted });

export const useTakeBack = () =>
  useChange((byHandId: ByHandId) => loft["requests.takeBack"]({ byHandId }), { reads: [KEYS.byHand] });

/** What others may ask agents for. */
export const useMayAsk = () => useQuery({ ...toldBy(KEYS.mayAsk), queryFn: () => ask(loft["requests.mayAsk"]()) });
export const useLetAsk = () => useChange((one: SaveMayAsk) => loft["requests.letAsk"](one), { reads: [KEYS.mayAsk] });
export const useEndMayAsk = () =>
  useChange((id: MayAskId) => loft["requests.endMayAsk"]({ id }), { reads: [KEYS.mayAsk] });

/** Which accounts have which tags, and so may ask for what is said for these. */
export const useTagged = () => useQuery({ ...toldBy(KEYS.tagged), queryFn: () => ask(loft["requests.tagged"]()) });
const byTags = { reads: [KEYS.tagged, KEYS.mayAsk] };
export const useGiveTag = () => useChange((one: GiveTag) => loft["requests.giveTag"](one), byTags);
export const useTakeTag = () => useChange((one: TakeTag) => loft["requests.takeTag"](one), byTags);

/** What may always be allowed from now on in what the project of a thread is inside of; nothing for one at the top. */
export const useAllowOffer = (threadId: Thread.ThreadId, hasParent: boolean) =>
  useQuery({
    ...toldBy([...KEYS.allowOffer, threadId]),
    queryFn: () => ask(loft["requests.offer"]({ threadId })),
    enabled: hasParent,
  }).data ?? undefined;

export const useAnswerAllowOffer = () =>
  useChange(
    (answer: { readonly projectId: ProjectId; readonly thing: Thing; readonly keep: boolean }) =>
      loft["requests.answerOffer"](answer),
    { reads: [KEYS.allowOffer, KEYS.policies] },
  );
