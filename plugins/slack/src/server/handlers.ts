import * as Effect from "effect/Effect";

import { SlackRpcs } from "../SlackRpcs.ts";
import { Accounts } from "./Accounts.ts";
import { namedChannels } from "./accountTools.ts";
import { Workspaces } from "./Workspaces.ts";

/** What the app is answered. */
export const handlers = SlackRpcs.toLayer(
  Effect.gen(function* () {
    const { shown, draft, save, remove } = yield* Workspaces;
    const accounts = yield* Accounts;
    return SlackRpcs.of({
      workspaces: () => shown,
      draft: () => draft,
      save: (wanted) => save(wanted),
      remove: ({ id }) => remove(id),
      accounts: () => accounts.list,
      statuses: () => accounts.statuses,
      addAccount: (wanted) => accounts.add(wanted),
      changeAccount: (wanted) => accounts.change(wanted),
      removeAccount: ({ id }) => accounts.remove(id),
      channels: () => namedChannels(accounts),
    });
  }),
);
