import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { CONTACTS } from "../Contact.ts";
import { ContactRpcs } from "../ContactRpcs.ts";
import { ContactsLive } from "./ContactsLive.ts";
import { ContactStoreLive } from "./ContactStoreLive.ts";
import { context } from "./context.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { appearing } from "./projection.ts";
import { rounds } from "./rounds.ts";
import { mentions, tools } from "./tools.ts";
import { whoIs } from "./whoIs.ts";

/** Who is who in all services that Loft is signed in to. */
export const contactsPlugin = ServerPlugin.make({
  id: CONTACTS,
  name: "Contacts",
  description: "Who people are in each service, for mentions with @ and for agents.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    tools,
    mentions,
    context,
    whoIs,
    appearing,
    rounds,
    Layer.provide(answers(ContactRpcs), handlers),
  ).pipe(Layer.provideMerge(ContactsLive), Layer.provide(ContactStoreLive)),
});

export default contactsPlugin;
