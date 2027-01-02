import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { CONTACTS } from "../Contact.ts";
import { CALLS } from "./calls.ts";
import { Client, makeContacts } from "./contacts.ts";

/** What the app knows of the plugin, however it is drawn. */
export const contactsClient = ClientPlugin.make({
  id: CONTACTS,
  name: "Contacts",
  description: "People and bots from all your services, for mentions with @ and in tabs.",
  layer: Layer.mergeAll(Layer.effect(Client, makeContacts()), Calls.add(CALLS)),
});
