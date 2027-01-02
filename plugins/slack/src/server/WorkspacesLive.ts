import { uuid } from "@loft/database/Store";
import { followConnections } from "@loft/plugin-chat/contract/connectionRows";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { connectionOf, PLUGIN, SlackProblem, WorkspaceId } from "../Workspace.ts";
import type { SaveWorkspace, Workspace } from "../Workspace.ts";
import { checkApp, checkBot } from "./checking.ts";
import type { SlackHttp } from "./slackHttp.ts";
import { NOT_REACHED, Workspaces } from "./Workspaces.ts";
import { WorkspaceStore } from "./WorkspaceStore.ts";
import type { StoredWorkspace } from "./WorkspaceStore.ts";

/** What a person has to do something about. */
const problemOf = ({ way, isHeard, problem, needsPerson, tokenProblem }: StoredWorkspace): string | null =>
  tokenProblem ?? (needsPerson ? problem : null) ?? (way === "webhook" && !isHeard ? NOT_REACHED : null);

export const makeWorkspaces = Effect.fn("makeWorkspaces")(function* () {
  const store = yield* WorkspaceStore;
  const { list } = store;
  const random = yield* SecureRandom.SecureRandom;
  const keychain = yield* Keychain;
  const turnedOff = yield* TurnedOff;
  const { addressOf } = yield* Hooks;
  const services = yield* Effect.context<Keychain | SlackHttp>();

  const { changes, stirring } = yield* followConnections({
    list,
    broken: "The workspaces of Slack were not looked for",
  });

  const shownOf = (one: StoredWorkspace): Workspace => {
    const { id, teamId, name, way, zoneId, botToken, appToken, hookKey } = one;
    const address = way === "webhook" ? addressOf(PLUGIN, hookKey).url : null;
    return { id, teamId, name, way, zoneId, botToken, appToken, address, problem: problemOf(one) };
  };
  const save = Effect.fn("Workspaces.save")(function* ({ id, zoneId, botToken, hears }: SaveWorkspace) {
    const all = yield* list;
    const before = id === null ? undefined : all.find((one) => one.id === id);
    if (id !== null && before === undefined) {
      return yield* new SlackProblem({ detail: "This workspace was removed" });
    }
    const bot = yield* checkBot(botToken);
    if (before !== undefined && bot.teamId !== before.teamId) {
      return yield* new SlackProblem({ detail: `This is the bot of ${bot.name}, and not of ${before.name}` });
    }
    if (before === undefined && all.some(({ teamId }) => teamId === bot.teamId)) {
      return yield* new SlackProblem({ detail: `${bot.name} is here already. Change that one.` });
    }
    yield* hears._tag === "Socket" ? checkApp(hears.appToken) : Effect.void;
    const newId = before?.id ?? WorkspaceId.make(yield* random.uuidV4());
    const drafted = hears._tag === "Webhook" ? uuid(hears.hookKey) : null;
    // One that was not heard so far by requests has the address that the person has just been shown.
    const hookKey =
      (before?.way === "webhook" ? before.hookKey : drafted) ?? before?.hookKey ?? (yield* random.uuidV4());
    const signedWith = hears._tag === "Webhook" ? hears.signingSecret : null;
    const secret = signedWith === null ? null : yield* keychain.seal(newId, signedWith);
    if (hears._tag === "Webhook" && secret === null && Option.isNone(yield* signingSecret(newId))) {
      return yield* new SlackProblem({ detail: "Enter the signing secret of the app" });
    }
    const written = store.write({
      ...bot,
      id: newId,
      zoneId,
      way: hears._tag === "Socket" ? "socket" : "webhook",
      botToken,
      appToken: hears._tag === "Socket" ? hears.appToken : (before?.appToken ?? null),
      hookKey,
      secret,
      version: before?.version ?? null,
    });
    const saved = yield* stirring(written);
    return saved === undefined
      ? yield* new SlackProblem({ detail: "Somebody else has just changed this. Look at it again." })
      : shownOf(saved);
  }, Effect.provideContext(services));

  const signingSecret = Effect.fnUntraced(function* (id: WorkspaceId) {
    const found = yield* store.secretOf(id);
    return found === undefined ? Option.none() : yield* keychain.open(id, found);
  });

  const shown = Effect.map(list, (all) => all.map(shownOf));

  const draft = Effect.map(random.uuidV4(), (hookKey) => ({
    hookKey,
    address: addressOf(PLUGIN, hookKey).url,
  }));

  const remove = Effect.fn("Workspaces.remove")(function* (id: WorkspaceId) {
    const gone = (yield* list).find((one) => one.id === id);
    yield* stirring(store.remove(id));
    yield* gone === undefined ? Effect.void : turnedOff.forget(connectionOf(gone));
  });

  const at = store.at;

  const sealed = store.secrets;

  const heard = Effect.fn("Workspaces.heard")((id: WorkspaceId) => stirring(store.heard(id)));

  const notHeard: Workspaces["Service"]["notHeard"] = Effect.fn("Workspaces.notHeard")((id, why) =>
    stirring(store.notHeard(id, why)),
  );

  const setTokenProblem = Effect.fn("Workspaces.setTokenProblem")((id: WorkspaceId, problem: string | null) =>
    stirring(store.setTokenProblem(id, problem)),
  );

  return Workspaces.of({
    list,
    changes,
    shown,
    draft,
    save,
    remove,
    at,
    signingSecret,
    sealed,
    heard,
    notHeard,
    setTokenProblem,
  });
});

export const WorkspacesLive = Layer.effect(Workspaces, makeWorkspaces());
