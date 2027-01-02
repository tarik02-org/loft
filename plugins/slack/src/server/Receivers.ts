import { Hooks } from "@loft/plugin/server/Hooks";
import type { HookAddress, HookAnswer, HookRequest, ListedHook, Shows } from "@loft/plugin/server/Hook";
import type { NotAccepted } from "effect/chat/ChatHandler";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { PLUGIN } from "../Workspace.ts";
import type { WorkspaceId } from "../Workspace.ts";
import type { Told } from "./Bots.ts";
import { Workspaces } from "./Workspaces.ts";
import type { StoredWorkspace } from "./WorkspaceStore.ts";

type Receive = (told: Told) => Effect.Effect<Schema.Json | undefined, NotAccepted>;

/** Who takes what comes to the addresses of workspaces: nobody, while nothing listens. */
export class Receivers extends Context.Service<
  Receivers,
  {
    /** Until the scope closes. */
    readonly put: (id: WorkspaceId, receive: Receive) => Effect.Effect<void, never, Scope.Scope>;
    readonly find: (id: WorkspaceId) => Receive | undefined;
  }
>()("slack/Receivers") {}

export const ReceiversLive = Layer.sync(Receivers, () => {
  const all = new Map<WorkspaceId, Receive>();

  const put = Effect.fn("Receivers.put")((id: WorkspaceId, receive: Receive) =>
    Effect.asVoid(
      Effect.acquireRelease(
        Effect.sync(() => all.set(id, receive)),
        () => Effect.sync(() => (all.get(id) === receive ? all.delete(id) : false)),
      ),
    ),
  );

  const find = (id: WorkspaceId) => all.get(id);

  return Receivers.of({ put, find });
});

/** The longest body that Slack sends is far less. */
const LONGEST = 1024 * 1024;
/** Slack waits for three seconds, and then sends an event again. */
const ANSWERED_WITHIN = "2500 millis";

const LATER: HookAnswer = { _tag: "Later" };
const UNREADABLE: HookAnswer = { _tag: "Unreadable" };
const said = (body?: Schema.Json): HookAnswer => ({ _tag: "Said", body });

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));
/** Slack asks so whether the address is Loft's, when somebody enters it there. */
const isChallenge = Schema.is(
  Schema.Struct({ type: Schema.Literal("url_verification"), challenge: Schema.NonEmptyString }),
);

/** An event is JSON, and a press is a form with JSON in it. Both come to the same address. */
const toldIn = ({ headers, body }: HookRequest): Option.Option<Told> => {
  const text = new TextDecoder().decode(body);
  return (headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")
    ? Option.map(decodeJson(new URLSearchParams(text).get("payload") ?? ""), (payload) => ({ _tag: "Press", payload }))
    : Option.map(decodeJson(text), (envelope) => ({ _tag: "Event", envelope }));
};

const makeHook = Effect.fn("makeHook")(function* () {
  const workspaces = yield* Workspaces;
  const receivers = yield* Receivers;

  const shownBy = (id: WorkspaceId) =>
    Effect.map(workspaces.signingSecret(id), (secret): Shows => ({
      _tag: "Proof",
      proof: {
        _tag: "TimedSignature",
        header: "x-slack-signature",
        prefix: "v0=",
        timeHeader: "x-slack-request-timestamp",
        before: (time) => `v0:${time}:`,
      },
      secret,
    }));

  /** When the last request came that was signed right. */
  const heardAt = new Map<WorkspaceId, number>();

  const receive = Effect.fn("Slack.receive")(function* (id: WorkspaceId, request: HookRequest) {
    const told = toldIn(request);
    if (Option.isNone(told)) {
      return UNREADABLE;
    }
    heardAt.set(id, yield* Clock.currentTimeMillis);
    yield* workspaces.heard(id);
    if (told.value._tag === "Event" && isChallenge(told.value.envelope)) {
      return said({ challenge: told.value.envelope.challenge });
    }
    const take = receivers.find(id);
    if (take === undefined) {
      return LATER;
    }
    return yield* take(told.value).pipe(
      Effect.map(said),
      Effect.catchTag("NotAccepted", () => Effect.succeed(LATER)),
      Effect.timeoutOrElse({ duration: ANSWERED_WITHIN, orElse: () => Effect.succeed(LATER) }),
    );
  });

  const addressOf = Effect.fnUntraced(function* ({ id }: StoredWorkspace) {
    const address: HookAddress = {
      shows: yield* shownBy(id),
      receive: (request) => receive(id, request),
      refused: ({ unproven, at }) =>
        // It is told some seconds later. The secret may be right by then.
        unproven === 0 || at <= (heardAt.get(id) ?? 0)
          ? Effect.void
          : workspaces.notHeard(id, {
              problem: "Requests come that are not signed with this signing secret. Enter the one of the app.",
              needsPerson: true,
            }),
    };
    return address;
  });

  return {
    name: PLUGIN,
    longest: LONGEST,
    find: (key: string) =>
      Effect.flatMap(workspaces.at(key), (found) => (found === undefined ? Effect.undefined : addressOf(found))),
    list: Effect.flatMap(workspaces.list, (all) =>
      Effect.forEach(
        all.filter(({ way }) => way === "webhook"),
        Effect.fnUntraced(function* ({ id, name, createdAt }) {
          const listed: ListedHook = {
            id,
            kindName: "Slack workspace",
            name,
            shows: yield* shownBy(id),
            row: id,
            createdAt,
            uses: [],
          };
          return listed;
        }),
      ),
    ),
  };
});

/** Takes what Slack sends to the addresses of workspaces. Whether it is Slack's, Loft finds out. */
export const hook = Hooks.addMade(makeHook());
