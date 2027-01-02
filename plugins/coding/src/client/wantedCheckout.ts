import type { ProjectId } from "@loft/domain/Project";
import { makeWanted } from "@loft/plugin/client/wanted";

import type { Checkout } from "../Changes.ts";

/** The checkout whose changes somebody has just chosen to see, by the project whose tab has them. */
export const wantedCheckout = makeWanted<ProjectId, Pick<Checkout, "id">>();
