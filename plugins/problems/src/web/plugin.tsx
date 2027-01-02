import { AT_HAND } from "@loft/domain/Thread";
import { useProjects, useThreads } from "@loft/plugin/client/known";
import { useNow } from "@loft/ui/useNow";
import { onlyIn } from "@loft/domain/Zones";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { Looks } from "@loft/plugin/web/Looks";
import { Mentions } from "@loft/plugin/web/Mentions";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MessageSquareWarningIcon } from "lucide-react";

import { ANSWERED, isWaiting, PROBLEM, ProblemId } from "../Problem.ts";
import { problemsClient } from "../client/plugin.ts";
import { Client, useProblems, useSeenProblems, within } from "../client/problems.ts";
import { ProblemLabel, ReportedRow, ReportedView } from "./Reported.tsx";
import { STATES } from "./words.ts";
import type { SettingsCountProps, SettingsThingsProps } from "@loft/plugin/web/SettingsPage";

const Problems = later(() => import("./Problems.tsx").then((file) => file.Problems));

function Waiting({ children }: SettingsCountProps) {
  const isHere = useIsUsableHere();
  const { data } = useProblems();
  const seen = useSeenProblems(data);
  const now = useNow();
  const threads = new Map(useThreads().map((one) => [one.id, one]));
  const projects = new Map(useProjects().map((one) => [one.id, one]));

  const count =
    data?.filter((line) => {
      if (!isWaiting(line) || !isHere(onlyIn(line.zoneId))) {
        return false;
      }
      if (seen !== null && line.firstAt > (seen[line.zoneId] ?? 0)) {
        return true;
      }

      return line.blocked.some((id) => {
        const thread = threads.get(id);
        if (thread === undefined || thread.closedAt !== null || now - thread.updatedAt >= AT_HAND) {
          return false;
        }
        const project = projects.get(thread.projectId);
        return project?.zoneId === line.zoneId && project.settled !== true;
      });
    }).length ?? 0;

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
        Looks.add({
          of: "call",
          views: { report_problem: (props) => inProblems(<ReportedView {...props} />) },
          rows: { report_problem: (props) => inProblems(<ReportedRow {...props} />) },
        }),
        Mentions.add({
          kind: PROBLEM,
          Label: (props) => inProblems(<ProblemLabel {...props} />),
          tab: () => undefined,
          row: {
            calledOf: (id) =>
              client.client.get({ problemId: ProblemId.make(id) }).pipe(
                Effect.map(({ title }) => title),
                Effect.orElseSucceed(() => undefined),
              ),
          },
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
