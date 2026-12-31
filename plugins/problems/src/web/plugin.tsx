import { onlyIn } from "@loft/domain/Zones";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MessageSquareWarningIcon } from "lucide-react";

import { ANSWERED, isWaiting } from "../Problem.ts";
import { problemsClient } from "../client/plugin.ts";
import { Client, useProblems, within } from "../client/problems.ts";
import { STATES } from "./words.ts";
import type { SettingsCountProps, SettingsThingsProps } from "@loft/plugin/web/SettingsPage";

const Problems = later(() => import("./Problems.tsx").then((file) => file.Problems));

function Waiting({ children }: SettingsCountProps) {
  const isHere = useIsUsableHere();
  const count = useProblems().data?.filter((line) => isWaiting(line) && isHere(onlyIn(line.zoneId))).length ?? 0;
  return children(count === 0 ? undefined : count);
}

/** For the search of the settings. */
const Found = ({ children }: SettingsThingsProps) =>
  children((useProblems().data ?? []).map(({ id, title, tool }) => ({ key: id, title, words: tool ?? "" })));

/** What agents have reported of Loft, in the app: on a page of its own, and where an answer came into a thread. */
export const problemsWebPlugin = WebPlugin.drawn(problemsClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inProblems = within(client);
      return Layer.mergeAll(
        Pages.add({
          at: "app",
          title: "Problems",
          icon: MessageSquareWarningIcon,
          words: "reports feedback issues bugs agents blocked",
          Things: (props) => inProblems(<Found {...props} />),
          Count: (props) => inProblems(<Waiting {...props} />),
          body: () => inProblems(<Problems />),
        }),
        Items.add(
          makeItemRow(ANSWERED, ({ data: { title, state, answer }, children }) =>
            children({
              icon: <MessageSquareWarningIcon className="size-4" />,
              title: state === "open" ? "Answered" : STATES[state],
              summary: title,
              ...(answer === null
                ? {}
                : {
                    details: (
                      <p data-find="" className="text-sm wrap-anywhere whitespace-pre-wrap">
                        {answer}
                      </p>
                    ),
                  }),
            }),
          ),
        ),
      );
    }),
  ),
});

export default problemsWebPlugin;
