import { Belongings } from "@loft/plugin/server/Belongings";
import { Items, readAs } from "@loft/plugin/server/Items";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Wants } from "@loft/plugin/server/Wants";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ANSWERED, PROBLEMS } from "../Problem.ts";
import { Answered, handlers } from "./handlers.ts";
import { mentions } from "./mentions.ts";
import { migrations, topics } from "./migrations.ts";
import { Problems } from "./Problems.ts";
import { ProblemsLive } from "./ProblemsLive.ts";
import { ProblemStoreLive } from "./ProblemStoreLive.ts";
import { answeredNote } from "./problemText.ts";
import { tools } from "./tools.ts";

/** What agents tell of Loft itself, and what the person says to that. */
export const problemsPlugin = ServerPlugin.make({
  id: PROBLEMS,
  name: "Problems",
  description: "Agents report what hinders them in Loft, and learn what you or other agents did about it.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    tools,
    mentions,
    // An agent has reported it, and the title may be another one's by now.
    Items.add(readAs(ANSWERED, ({ title, ...answered }) => ({ notes: [answeredNote(answered)], data: { title } }))),
    Wants.addMade(Effect.map(Problems, ({ wantsIn }) => ({ of: wantsIn }))),
    Belongings.addMade(
      Effect.map(Problems, ({ ofProjects }) => ({ one: "problem report", several: "problem reports", of: ofProjects })),
    ),
    Layer.provide(answers(Answered), handlers),
  ).pipe(Layer.provide(ProblemsLive), Layer.provide(ProblemStoreLive)),
});

export default problemsPlugin;
