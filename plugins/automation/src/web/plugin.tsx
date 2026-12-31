import { makeAdded } from "@loft/plugin/Opening";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import { Entries } from "@loft/plugin/web/Entries";
import { Listed } from "@loft/plugin/web/Listed";
import { Pages } from "@loft/plugin/web/Pages";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import { ListOutline } from "@loft/ui/Outline";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { CalendarClockIcon } from "lucide-react";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { createStore } from "zustand";

import { Client, within } from "../client/automation.ts";
import { automationClient } from "../client/plugin.ts";
import { Regularly } from "../contract/Regularly.ts";
import { SourceForms } from "../contract/SourceForms.ts";
import type { SourceForm } from "../contract/SourceForms.ts";
import { AutomationsFound, WakingAutomation } from "./AutomationsFound.tsx";
import { AutomationDialog } from "./dialog.ts";
import { Schedule, SCHEDULE } from "./Schedule.tsx";
import { withinForms } from "./SourcePart.tsx";

const AllAutomations = later(() => import("./AutomationPages.tsx").then((file) => file.AllAutomations));
const ProjectAutomations = later(() => import("./AutomationPages.tsx").then((file) => file.ProjectAutomations));
const OneAutomation = dialogLater(() => import("./AutomationPages.tsx").then((file) => file.OneAutomation));
/** These stand on pages with other things, which stay as they are meanwhile. */
const inList = (list: ReactNode) => <Suspense fallback={<ListOutline />}>{list}</Suspense>;

/** What agents do when nobody asks them, in the app: beside the projects, on their pages, in menus and at a glance. */
export const automationWebPlugin = WebPlugin.drawn(automationClient, {
  gives: [Regularly, SourceForms],
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const shared = yield* Client;
      const forms = createStore((): ReadonlyArray<SourceForm> => []);
      const inAutomation = (node: ReactNode) => within(shared)(withinForms({ forms })(node));
      const sources = Layer.effect(
        SourceForms,
        Effect.gen(function* () {
          const { add, changes } = yield* makeAdded<SourceForm>();
          yield* changes.pipe(
            Stream.runForEach((all) =>
              Effect.sync(() => {
                forms.setState(
                  all.map(({ thing }) => thing),
                  true,
                );
              }),
            ),
            Effect.forkScoped,
          );
          return { add };
        }),
      );
      const shown = Layer.mergeAll(
        Pages.add({
          at: "projects",
          title: "Automations",
          icon: CalendarClockIcon,
          words: "schedule cron timer reminder webhook http hook",
          Things: (props) => inAutomation(<AutomationsFound {...props} />),
          body: () => inAutomation(inList(<AllAutomations />)),
        }),
        Blocks.add({
          at: "project.byItself",
          body: ({ project }) => inAutomation(inList(<ProjectAutomations project={project} />)),
        }),
        Commands.add({ command: SCHEDULE }),
        Blocks.add({ at: "thread.open", body: (props) => inAutomation(<Schedule {...props} />) }),
        Entries.add({
          at: "project",
          label: "Automate…",
          icon: CalendarClockIcon,
          Dialog: ({ project, onClose }) => inAutomation(<AutomationDialog projectId={project.id} onClose={onClose} />),
        }),
        Entries.add({
          at: "thread",
          label: "Automate…",
          icon: CalendarClockIcon,
          // Nothing can wake a subagent.
          isFor: ({ parent }) => parent === null,
          Dialog: ({ thread, onClose }) =>
            inAutomation(<AutomationDialog projectId={thread.projectId} threadId={thread.id} onClose={onClose} />),
        }),
        Listed.add({
          at: "wakes",
          Thing: (props) => inAutomation(<WakingAutomation {...props} />),
          Dialog: (props) => inAutomation(<OneAutomation {...props} />),
        }),
      );
      const regularly = Layer.succeed(Regularly, {
        Dialog: ({ title, prompt, model, onClose }) =>
          inAutomation(<AutomationDialog begins={{ title, prompt }} option={model} onClose={onClose} />),
      });
      return Layer.mergeAll(shown, regularly, sources);
    }),
  ),
});

export default automationWebPlugin;
