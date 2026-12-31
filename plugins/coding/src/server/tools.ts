import * as Layer from "effect/Layer";

import { issueTools } from "./tools/issues.ts";
import { pullTools } from "./tools/pulls.ts";
import { repoTools } from "./tools/repos.ts";
import { trackerTools } from "./tools/tracker.ts";

/** What agents have for hosts. Each part is offered only to threads that have an account on a host that can do it. */
export const tools = Layer.mergeAll(pullTools, issueTools, trackerTools, repoTools);
