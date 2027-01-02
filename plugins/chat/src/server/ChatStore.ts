import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeAsks } from "./store/asks.ts";
import { makeBundles } from "./store/bundles.ts";
import { makeChannels } from "./store/channels.ts";
import { makeGroups } from "./store/groups.ts";
import { makeLines } from "./store/lines.ts";
import { makeMarks } from "./store/marks.ts";
import { makeMessages } from "./store/messages.ts";
import { makeMoves } from "./store/moves.ts";
import { makeOpenings } from "./store/openings.ts";
import { makeOwners } from "./store/owners.ts";
import { makeReactions } from "./store/reactions.ts";
import { makeReplies } from "./store/replies.ts";
import { makeReports } from "./store/reports.ts";
import { makeRules } from "./store/rules.ts";
import { makeTalks } from "./store/talks.ts";
import { makeTies } from "./store/ties.ts";
import { makeWorkspaces } from "./store/workspaces.ts";
import { makeWritten } from "./store/written.ts";

const makeChatStore = Effect.fn("makeChatStore")(() =>
  Effect.all({
    asks: makeAsks(),
    bundles: makeBundles(),
    channels: makeChannels(),
    groups: makeGroups(),
    lines: makeLines(),
    marks: makeMarks(),
    messages: makeMessages(),
    moves: makeMoves(),
    openings: makeOpenings(),
    owners: makeOwners(),
    reactions: makeReactions(),
    replies: makeReplies(),
    reports: makeReports(),
    rules: makeRules(),
    talks: makeTalks(),
    ties: makeTies(),
    workspaces: makeWorkspaces(),
    written: makeWritten(),
  }),
);

/** The tables of the plugin, by what they are about. */
export class ChatStore extends Context.Service<ChatStore, Effect.Success<ReturnType<typeof makeChatStore>>>()(
  "chat/ChatStore",
) {}
export const ChatStoreLive = Layer.effect(ChatStore, makeChatStore());
