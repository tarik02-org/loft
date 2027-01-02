import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { makeContactStore } from "./ContactStoreLive.ts";

/** The tables of the plugin, by what they are about. They have no rules, and hand errors of the database on. */
export class ContactStore extends Context.Service<ContactStore, Effect.Success<ReturnType<typeof makeContactStore>>>()(
  "@loft/plugin-contacts/server/ContactStore",
) {}
