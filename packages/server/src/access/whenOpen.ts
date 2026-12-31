import type { CallId } from "@loft/domain/CallId";
import { storeOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { answererOf } from "@loft/domain/Request";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { Requests } from "./Requests.ts";
import { Site } from "../site/Site.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";

type NotHad = Effect.Error<ReturnType<CredentialPlaces["Service"]["current"]>>;
const isLocked = (error: NotHad): boolean => error._tag === "PlaceClosed" && error.isLocked === true;

/** Where a person opens what a plugin keeps. */
const placeUrl = (home: string, plugin: PluginId): string =>
  `${home}/?${new URLSearchParams({ settings: plugin }).toString()}`;

/** For a call that needs something of a place: a person is asked to open one that is locked, and it goes on then. */
export const makeWhenOpen = Effect.fn("makeWhenOpen")(function* () {
  const places = yield* CredentialPlaces;
  const requests = yield* Requests;
  const { home } = yield* Site;
  return Effect.fnUntraced(function* <A>(
    { threadId, callId }: { readonly threadId: ThreadId; readonly callId: CallId },
    ref: CredentialRef,
    use: Effect.Effect<A, NotHad>,
  ) {
    const first = yield* Effect.result(use);
    if (Result.isSuccess(first)) {
      return first.success;
    }
    const place = places.place(storeOf(ref));
    if (place?.lock === undefined || !isLocked(first.failure)) {
      return yield* Tool.toFailure(first.failure);
    }
    const { name, title, plugin } = place;
    const answer = yield* requests.ask({
      threadId,
      callId,
      key: `unlock:${name}`,
      ask: {
        _tag: "Visit",
        from: "Loft",
        message: `The agent needs ${ref}, which is locked. The agent continues automatically once you unlock it.`,
        url: placeUrl(home, plugin),
        unlock: { place: name, title, wanted: ref, ...(yield* place.lock.about) },
      },
    });
    if (answer._tag === "Visited") {
      return yield* Effect.mapError(use, Tool.toFailure);
    }
    const note = answer._tag === "Declined" ? answer.note : undefined;
    return yield* Tool.failed(
      `${answererOf(answer)} did not unlock ${ref}${note === undefined ? ". Go on without it, or say in your answer what you could not do." : ` and says:\n\n${note}`}`,
    );
  });
});
