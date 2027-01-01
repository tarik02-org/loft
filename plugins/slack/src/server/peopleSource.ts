import * as SlackWebApi from "@effect/chat-slack/SlackWebApi";
import type { Keychain } from "@loft/plugin/server/Keychain";
import { People, PeopleProblem } from "@loft/plugin/server/People";
import type { PeopleAt } from "@loft/plugin/server/People";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";

import { PLUGIN, connectionOf } from "../Workspace.ts";
import { makeDirectory, problemOf } from "./directory.ts";
import { mentionOf } from "./mentions.ts";
import { makePeople } from "./people.ts";
import { READ_LATER, signedWith } from "./slackHttp.ts";
import type { SlackHttp } from "./slackHttp.ts";
import { Workspaces } from "./Workspaces.ts";
import type { StoredWorkspace } from "./WorkspaceStore.ts";
import { onlyIn } from "@loft/domain/Zones";

const MOST = 100;
/** Anew once a person has changed something of it, such as its token. */
const keyOf = ({ id, version }: StoredWorkspace): string => `${id} ${version}`;
const REMOVED = new PeopleProblem({ detail: "The workspace was removed, or is turned off" });

/** Asks who is in a workspace. */
const makeAsking = Effect.fnUntraced(function* ({ teamId, name, botToken }: StoredWorkspace) {
  const http = yield* signedWith(botToken);
  const api = yield* SlackWebApi.make({ botToken: Redacted.make(READ_LATER) }).pipe(
    Effect.provideService(HttpClient.HttpClient, http),
  );
  const workplace = { teamId, placeName: name };
  return {
    who: yield* makePeople({ api, ...workplace }),
    search: yield* makeDirectory({ api, ...workplace }),
  };
});

/** The people of the workspaces, for whatever looks for people. It needs no chats. */
export const peopleSource = People.addMade(
  Effect.gen(function* () {
    const workspaces = yield* Workspaces;
    const turnedOff = yield* TurnedOff;
    const services = yield* Effect.context<Keychain | SlackHttp>();

    const those = Effect.flatMap(workspaces.list, (all) =>
      Effect.filter(all, (workspace) => Effect.map(turnedOff.has(connectionOf(workspace)), (isOff) => !isOff)),
    );
    const known = yield* Cache.make({
      capacity: MOST,
      timeToLive: Duration.infinity,
      lookup: Effect.fnUntraced(function* (key: string) {
        const workspace = (yield* workspaces.list).find((one) => keyOf(one) === key);
        return workspace === undefined ? yield* REMOVED : yield* Effect.provideContext(makeAsking(workspace), services);
      }),
    });
    const asking = Effect.fnUntraced(function* ({ key }: PeopleAt) {
      const workspace = (yield* those).find(({ id }) => id === key);
      return workspace === undefined
        ? yield* REMOVED
        : { ...(yield* Cache.get(known, keyOf(workspace))), teamId: workspace.teamId };
    });

    return {
      service: PLUGIN,
      name: "Slack",
      areNamesKept: true,
      list: Effect.map(those, (all) =>
        all.map(({ id, name, botToken, zoneId, tokenProblem }) => ({
          key: id,
          name,
          credential: botToken,
          zones: onlyIn(zoneId),
          problem: tokenProblem,
        })),
      ),
      // The account is the bot's own, and nobody's.
      me: () => Effect.undefined,
      lookUp: Effect.fnUntraced(function* (at, { place, id }) {
        const { teamId, who } = yield* asking(at);
        // An ID is another's in any other workspace.
        return place === teamId
          ? yield* who(id).pipe(
              Effect.map((person) => person.known),
              Effect.catchIf(
                ({ reason }) => reason._tag === "NotFound",
                () => Effect.undefined,
              ),
              Effect.catchTag("ChatError", problemOf),
            )
          : undefined;
      }),
      search: (at, words) => Effect.flatMap(asking(at), ({ search }) => search(words)),
      write: mentionOf,
    };
  }),
);
