import { RequestRpcs } from "@loft/domain/RequestRpcs";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { answerRequest } from "../actions/answerRequest.ts";
import { changeProposed, undoProposed } from "../actions/changeProposed.ts";
import type { Catalog } from "../catalog/Catalog.ts";
import { answerWithLevel } from "./answerWithLevel.ts";
import { Caller, partyOf } from "../auth/Auth.ts";
import type { Attachments } from "../files/Attachments.ts";
import type { Engines } from "../engines/Engines.ts";
import { needsSession, SignedIn } from "../http/SignedIn.ts";
import type { Threads } from "../threads/Threads.ts";
import type { GivenCredentials } from "../credentials/GivenCredentials.ts";
import type { Profiles } from "../profiles/Profiles.ts";
import type { Projects } from "../projects/Projects.ts";
import { AllowOffers } from "./AllowOffers.ts";
import { givenBefore } from "./givenBefore.ts";
import { MayAsks } from "./MayAsks.ts";
import { Requests } from "./Requests.ts";
import { SaidByHand } from "./SaidByHand.ts";

export const requestRpcs = RequestRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const store = yield* Requests;
    const byHand = yield* SaidByHand;
    const offers = yield* AllowOffers;
    const mayAsks = yield* MayAsks;
    const services = yield* Effect.context<
      | Attachments
      | Catalog
      | Engines
      | GivenCredentials
      | Profiles
      | Projects
      | Requests
      | SqlClient.SqlClient
      | Threads
    >();
    return RequestRpcs.of({
      "requests.open": () => store.open,
      "requests.ofThread": ({ threadId }) => store.ofThread(threadId),
      "requests.answer": ({ requestId, answer, attachmentIds, credentials, level }) =>
        answer._tag === "Changed"
          ? Effect.andThen(needsSession, Effect.provideContext(changeProposed(requestId, answer), services))
          : level !== undefined
            ? Effect.andThen(needsSession, Effect.provideContext(answerWithLevel(requestId, answer, level), services))
            : Effect.flatMap(Caller, ({ identity }) =>
                Effect.provideContext(
                  answerRequest(requestId, answer, { attachmentIds, credentials, through: partyOf(identity) }),
                  services,
                ),
              ),
      "requests.undo": ({ requestId }) =>
        Effect.andThen(needsSession, Effect.provideContext(undoProposed(requestId), services)),
      "requests.hold": ({ requestId }) => store.hold(requestId),
      "requests.givenBefore": ({ requestId }) => Effect.provideContext(givenBefore(requestId), services),
      "requests.byHand": () => byHand.list,
      "requests.takeBack": ({ byHandId }) => byHand.takeBack(byHandId),
      "requests.offer": ({ threadId }) => offers.in(threadId),
      "requests.answerOffer": ({ projectId, thing, keep }) => offers.answer(projectId, thing, keep),
      "requests.mayAsk": () => mayAsks.list,
      "requests.letAsk": (one) => Effect.andThen(needsSession, mayAsks.save(one)),
      "requests.endMayAsk": ({ id }) => Effect.andThen(needsSession, mayAsks.remove(id)),
      "requests.tagged": () => mayAsks.tagged,
      "requests.giveTag": (one) => Effect.andThen(needsSession, mayAsks.giveTag(one)),
      "requests.takeTag": (one) => Effect.andThen(needsSession, mayAsks.takeTag(one)),
    });
  }),
);
