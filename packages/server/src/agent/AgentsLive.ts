import * as Layer from "effect/Layer";

import { AgentRunnerLive } from "./AgentRunnerLive.ts";
import { AgentSessionsLive } from "./AgentSessionsLive.ts";
import { GoingCallsLive } from "./GoingCallsLive.ts";
import { LeftCallsLive } from "./LeftCallsLive.ts";
import { LeftCallStoreLive } from "./LeftCallStoreLive.ts";
import { LiveThreadsLive } from "./LiveThreadsLive.ts";
import { MeasuringLive } from "./MeasuringLive.ts";
import { PlacesLive } from "./PlacesLive.ts";
import { SubagentsLive } from "./SubagentsLive.ts";

/** What runs the agents of threads, each on what comes after it. */
export const AgentsLive = AgentRunnerLive.pipe(
  Layer.provideMerge(AgentSessionsLive),
  Layer.provideMerge(Layer.merge(LeftCallsLive, SubagentsLive)),
  Layer.provideMerge(Layer.mergeAll(LiveThreadsLive, MeasuringLive, PlacesLive)),
  Layer.provideMerge(Layer.merge(GoingCallsLive, LeftCallStoreLive)),
);
