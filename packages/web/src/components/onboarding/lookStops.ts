import * as Effect from "effect/Effect";

import { isDialogOpen } from "#/commands/place.ts";
import { isShown, turn } from "#/components/onboarding/commands.ts";
import { AskPicture, SignsPicture } from "#/components/onboarding/pictures.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { until } from "#/components/onboarding/tour.ts";
import type { Stop } from "#/components/onboarding/tour.ts";

const showSidebar = turn("sidebar.toggle", true);

interface Wide {
  /** Whether the page is that of a thread, with tabs beside it. */
  readonly hasTabs: boolean;
  /** Whether the person has the tab with the files already: then it stays where it is. */
  readonly hasFiles: boolean;
  /** The key for the search, as it is written here. */
  readonly searchKey: string | undefined;
}

/** What is where in a wide window. What the person does themselves brings them to the next one. */
export const wideStops = ({ hasTabs, hasFiles, searchKey }: Wide): ReadonlyArray<Stop> => [
  {
    id: "threads",
    title: "Your threads and projects",
    body: "Each row is a thread, or a project with several. New starts another. The sign on a row says how it stands:",
    Picture: SignsPicture,
    go: showSidebar,
    spot: SPOTS.threads,
    side: "right",
  },
  ...(hasTabs && hasFiles
    ? [
        {
          id: "tabs",
          title: "What is open in tabs",
          body: "Files, terminals and changes open in tabs beside the thread’s. + opens another, and × on a tab closes it, which ends nothing.",
          go: Effect.void,
          spot: SPOTS.newTab,
          side: "left" as const,
        },
      ]
    : []),
  ...(hasTabs && !hasFiles
    ? [
        {
          id: "open",
          title: "Open something in a tab",
          body: "Files, terminals and changes open in tabs beside the thread’s. Press + and choose Files.",
          go: turn("files.toggle", false),
          spot: SPOTS.newTab,
          // Below is the menu that it opens.
          side: "left" as const,
          done: until(() => isShown("files.toggle")),
        },
        {
          id: "close",
          title: "Close it again",
          body: "Press × on its tab. That takes the tab off the screen and ends nothing.",
          go: turn("files.toggle", true),
          spot: SPOTS.filesTab,
          done: until(() => !isShown("files.toggle")),
        },
      ]
    : []),
  {
    id: "asks",
    title: "Decide how far an agent goes",
    body: "Choose its permission level here. What it may not do without you, it asks for with a card at the end of the thread:",
    Picture: AskPicture,
    go: hasFiles ? Effect.void : turn("files.toggle", false),
    spot: SPOTS.model,
    side: "top",
  },
  {
    id: "search",
    title: "Find anything",
    body: `Threads, what was said in them, settings and commands. Press Search${searchKey === undefined ? "" : ` or ${searchKey}`} and have a look.`,
    go: showSidebar,
    spot: SPOTS.search,
    side: "right",
    // What they have found there may be in the settings, which lie over the page too.
    done: Effect.andThen(
      SPOTS.searchField.comes,
      until(() => SPOTS.searchField.find() === undefined && !isDialogOpen()),
    ),
  },
  {
    id: "settings",
    title: "Settings, for all or for one project",
    body: "These are for all of Loft. A project has its own, in the menu of its row.",
    go: showSidebar,
    spot: SPOTS.settings,
    side: "right",
  },
];

/** And on a phone, on the page with the threads. */
export const PHONE_STOPS: ReadonlyArray<Stop> = [
  {
    id: "threads",
    title: "Your threads and projects",
    body: "Each row is a thread, or a project with several. The sign on a row says how it stands:",
    Picture: SignsPicture,
    go: Effect.void,
    spot: SPOTS.threads,
  },
  {
    id: "new",
    title: "Start a thread",
    body: "Write what you want done on the next page. Nothing starts until you send it.",
    go: Effect.void,
    spot: SPOTS.newThread,
    side: "top",
  },
  {
    id: "search",
    title: "Find anything",
    body: "Threads, what was said in them, settings and commands.",
    go: Effect.void,
    spot: SPOTS.search,
  },
  {
    id: "settings",
    title: "Settings, for all or for one project",
    body: "These are for all of Loft. Hold a row to get to those of its project.",
    go: Effect.void,
    spot: SPOTS.settings,
    side: "top",
  },
];
