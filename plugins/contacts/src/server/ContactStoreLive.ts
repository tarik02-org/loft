import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ContactStore } from "./ContactStore.ts";
import { makeAppearedRows } from "./store/appeared.ts";
import { makeContactRows } from "./store/contacts.ts";
import { makeHandleRows } from "./store/handles.ts";
import { makeJoinRows } from "./store/joins.ts";
import { makeProposalRows } from "./store/proposals.ts";

export const makeContactStore = Effect.fn("makeContactStore")(() =>
  Effect.all({
    appeared: makeAppearedRows(),
    contacts: makeContactRows(),
    handles: makeHandleRows(),
    joins: makeJoinRows(),
    proposals: makeProposalRows(),
  }),
);

export const ContactStoreLive = Layer.effect(ContactStore, makeContactStore());
