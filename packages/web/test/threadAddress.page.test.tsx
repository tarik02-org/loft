import { WIDE } from "./page.ts";
import { afterwards, draw } from "./draw.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useParams,
} from "@tanstack/react-router";
import { createDockview } from "dockview-react";
import * as Effect from "effect/Effect";
import { beforeAll, expect, it } from "vite-plus/test";

import { useAddress } from "../src/components/dock/useAddress.ts";
import { queryClient, setSignedIn } from "@loft/client/connection/client";
import { makeArrangement } from "../src/dock/Arrangement.ts";
import { showThread } from "../src/dock/opening.ts";
import { projectOf } from "@loft/domain/testing/threads";

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
  queryClient.setQueryData(["settings"], { panels: {} });
});

const PROJECT = projectOf("shop");
const [FIRST, SECOND] = [ThreadId.make("first"), ThreadId.make("second")];

function openDock() {
  const element = document.createElement("div");
  document.body.append(element);
  const api = createDockview(element, {
    disableAutoResizing: true,
    createComponent: () => ({ element: document.createElement("div"), init: () => undefined }),
  });
  api.layout(WIDE.width, WIDE.height);
  afterwards(() => {
    api.dispose();
    element.remove();
  });
  return makeArrangement(api);
}

/** Opens the app's dock at this address, and keeps every address that comes after it. */
async function openAt(address: string) {
  const dock = openDock();
  const root = createRootRoute({
    component: function Addressed() {
      const { threadId } = useParams({ strict: false });
      useAddress(dock, {
        project: PROJECT,
        threadId: threadId === undefined ? undefined : ThreadId.make(threadId),
        draft: false,
        file: undefined,
      });
      return null;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/threads/$threadId" }),
      createRoute({ getParentRoute: () => root, path: "/projects/$projectId" }),
    ]),
    history: createMemoryHistory({ initialEntries: [address] }),
  });
  await router.load();
  const after = Array<string>();
  afterwards(router.history.subscribe(({ location }) => after.push(location.href)));
  draw(<RouterProvider router={router} />);
  const until = (threadId: ThreadId) =>
    Effect.runPromise(
      waitUntil(
        `the tab of ${threadId}`,
        (id: string | undefined) => id === `thread:${threadId}`,
      )(Effect.sync(() => dock.api.activePanel?.id)),
    );
  return { dock, after, until };
}

it("leaves all that the address says of a thread, until another one is shown", async () => {
  const { dock, after, until } = await openAt(`/threads/${FIRST}?signedIn=done`);
  await until(FIRST);
  showThread(dock, SECOND);
  await until(SECOND);
  await Effect.runPromise(
    waitUntil(
      "the address of the second",
      (href: string | undefined) => href === `/threads/${SECOND}`,
    )(Effect.sync(() => after.at(-1))),
  );
  // The first was shown by its own address, which nobody had to write again.
  expect(after).toEqual([`/threads/${SECOND}`]);
});
