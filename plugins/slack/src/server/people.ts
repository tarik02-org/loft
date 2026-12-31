import type { ChatPerson, PersonKind } from "@loft/plugin-chat/contract/Chat";
import { namesOf } from "@loft/domain/Who";
import type { SlackWebApi } from "@effect/chat-slack/SlackWebApi";
import { ChatError, InvalidResponse } from "effect/chat/ChatError";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Workspace.ts";

const Flag = Schema.optionalKey(Schema.Boolean);
const Text = Schema.optionalKey(Schema.String);
/** Of `users.info` and `users.list`: only what is read here. */
const SlackUser = Schema.Struct({
  id: Schema.String,
  team_id: Text,
  name: Text,
  real_name: Text,
  profile: Schema.optionalKey(Schema.Struct({ display_name: Text, real_name: Text })),
  deleted: Flag,
  is_bot: Flag,
  is_workflow_bot: Flag,
  is_restricted: Flag,
  is_ultra_restricted: Flag,
  is_stranger: Flag,
  enterprise_user: Schema.optionalKey(Schema.Struct({ teams: Schema.optionalKey(Schema.Array(Schema.String)) })),
});
type SlackUser = typeof SlackUser.Type;
const decodeOne = Schema.decodeUnknownOption(SlackUser);
/** Those of a list that can be read. */
export const decodeEach = (users: ReadonlyArray<unknown>): ReadonlyArray<SlackUser> =>
  users.flatMap((user) => Option.toArray(decodeOne(user)));
const decodeUser = Schema.decodeUnknownEffect(Schema.Struct({ user: SlackUser }));
const decodeBot = Schema.decodeUnknownEffect(Schema.Struct({ bot: Schema.Struct({ name: Text }) }));

/** Slack's own, of which it says that it is no bot. */
const SLACKBOT = "USLACKBOT";

/**
 * What somebody is, by what Slack says of them, and never by a name. Whoever is not surely of this workspace is a stranger.
 * That is not `is_stranger`: Slack says it only of people of another workspace that share no channel with the bot, and so
 * of none that could write to it.
 */
export function kindOf(user: SlackUser, teamId: string): PersonKind {
  if (user.id === SLACKBOT || user.is_bot === true || user.is_workflow_bot === true) {
    return "bot";
  }
  // Within an organization, people have one account for several of its workspaces.
  const isOfHere = user.team_id === teamId || (user.enterprise_user?.teams ?? []).includes(teamId);
  if (!isOfHere || user.is_stranger === true || user.deleted === true) {
    return "stranger";
  }
  return user.is_restricted === true || user.is_ultra_restricted === true ? "guest" : "member";
}

const KEPT_FOR = Duration.minutes(10);
const MOST = 1000;

export interface Workplace {
  readonly teamId: string;
  /** What the workspace is called. */
  readonly placeName: string;
}
interface PeopleOf extends Workplace {
  readonly api: SlackWebApi["Service"];
}

export function personOf(user: SlackUser, { teamId, placeName }: Workplace): ChatPerson {
  const { id, name, real_name: realName, profile = {} } = user;
  const kind = kindOf(user, teamId);
  const names = namesOf({ handle: profile.display_name || name, name: profile.real_name ?? realName ?? name });
  return { known: { service: PLUGIN, place: teamId, placeName, id, ...names, isBot: kind === "bot" }, kind };
}

const unreadable = () =>
  new ChatError({ platform: PLUGIN, op: "who", reason: new InvalidResponse({ detail: "unreadable_user" }) });

/** Who somebody is there, asked once in ten minutes. A failure is not kept. */
export const makePeople = Effect.fnUntraced(function* ({ api, teamId, placeName }: PeopleOf) {
  const place = { service: PLUGIN, place: teamId, placeName };
  /** An app that writes without a user of its own has only this. */
  const botBy = Effect.fnUntraced(function* (id: string) {
    const answer = yield* api.call("bots.info", { bot: id });
    const { bot } = yield* Effect.catchTag(decodeBot(answer), "SchemaError", unreadable);
    const person: ChatPerson = { known: { ...place, id, ...namesOf(bot), isBot: true }, kind: "bot" };
    return person;
  });
  const userBy = Effect.fnUntraced(function* (id: string) {
    const answer = yield* api.call("users.info", { user: id });
    const { user } = yield* Effect.catchTag(decodeUser(answer), "SchemaError", unreadable);
    return personOf(user, { teamId, placeName });
  });
  const cache = yield* Cache.makeWith((id: string) => (id.startsWith("B") ? botBy(id) : userBy(id)), {
    capacity: MOST,
    timeToLive: Exit.match({ onSuccess: () => KEPT_FOR, onFailure: () => Duration.zero }),
  });
  return (id: string) => Cache.get(cache, id);
});
