import { draw } from "./draw.ts";

import { queryClient, setSignedIn } from "@loft/client/connection/client";
import type * as Rpc from "@loft/client/connection/rpc";
import { CallId } from "@loft/domain/CallId";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Terminal from "@loft/domain/Terminal";
import * as Thread from "@loft/domain/Thread";
import { ServerAway } from "@loft/plugin/client/ask";
import { QueryClientProvider } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import { createElement, useContext } from "react";
import type { ReactNode } from "react";
import { beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

import { WorkDetails } from "../src/components/timeline/WorkDetails.tsx";
import { TimelineContext } from "../src/components/timeline/context.ts";
import { wantedInThread } from "@loft/client/thread/wanted";
import { ThreadIdContext } from "@loft/client/thread/longParts";
import { openCommand } from "@loft/client/thread/openCommand";
import { isInWorkspace } from "@loft/client/timeline/toolCalls";
import { turnOf } from "@loft/client/testing/turns";

const THREAD = Thread.ThreadId.make("00000000-0000-4000-8000-000000000001");

/** The terminals that the server has for commands of the thread; nothing while it cannot be reached. */
let terminals: ReadonlyArray<Terminal.Terminal> | undefined = [];
function commands() {
  return terminals === undefined ? Effect.fail(new ServerAway({ cause: "Not reached" })) : Effect.succeed(terminals);
}
vi.mock("@loft/client/connection/rpc", async (original) => {
  const rpc = await original<typeof Rpc>();
  return { ...rpc, loft: { ...rpc.loft, "terminals.commands": commands } };
});

beforeAll(() => {
  // Or the page would look for a server.
  setSignedIn(false);
});
beforeEach(() => {
  terminals = [];
  wantedInThread.done(THREAD);
});
it.each([
  ["workspace", false, true],
  ["workspace", true, true],
  // Left out, it is the environment if there is one.
  [undefined, false, true],
  [undefined, true, false],
  ["mac", true, false],
  // One that is not attached any more is still none of the workspace.
  ["mac", false, false],
])("knows whether a command at %s ran in the workspace, with environments: %s", (at, hasEnvironments, isThere) => {
  expect(isInWorkspace(at, hasEnvironments)).toBe(isThere);
});

type Call = Pick<Thread.ToolCall, "name" | "arguments"> & { readonly calls?: ReadonlyArray<Thread.ScriptCall> };

/** What an opened call has to press, and what has been opened by that. */
function opened({ calls = [], ...call }: Call, hasEnvironments: boolean) {
  const came: Array<string> = [];
  const Around = ({ children }: { readonly children: ReactNode }) => {
    const usual = useContext(TimelineContext);
    const value = {
      ...usual,
      hasEnvironments,
      openFiles: () => {
        came.push("files");
      },
      openTerminal: (callId: string) => {
        came.push(`terminal of ${callId}`);
        return Promise.resolve();
      },
    };
    return createElement(TimelineContext, { value }, children);
  };
  const work = {
    id: "c",
    at: 0,
    status: "done",
    content: { _tag: "Call", call: { callId: CallId.make("c"), ...call }, result: undefined, output: "", calls },
  } as const;
  const { place } = draw(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        ThreadIdContext,
        { value: THREAD },
        createElement(Around, null, createElement(WorkDetails, { work })),
      ),
    ),
  );
  return { buttons: [...place.querySelectorAll("button")], came };
}

const leadsTo = (at: string | undefined, hasEnvironments: boolean) => {
  const args = { command: "sleep 60", ...(at === undefined ? {} : { at }) };
  const { buttons, came } = opened({ name: "bash", arguments: args }, hasEnvironments);
  const button = buttons.find((one) => one.getAttribute("aria-label")?.startsWith("Open") === true);
  button?.click();
  return [button?.getAttribute("aria-label"), came];
};

it("offers the files at a command of the workspace, and a terminal only in an environment", () => {
  expect(leadsTo(undefined, false)).toEqual(["Open the files", ["files"]]);
  expect(leadsTo("workspace", true)).toEqual(["Open the files", ["files"]]);
  expect(leadsTo(undefined, true)).toEqual(["Open its terminal", ["terminal of c"]]);
  expect(leadsTo("mac", true)).toEqual(["Open its terminal", ["terminal of c"]]);
});

/** A command that a script ran. */
const made = (number: number, input: object): Thread.ScriptCall => ({
  callId: CallId.make(`c/${number}`),
  name: "bash",
  input: JSON.stringify(input),
  state: "done",
  error: null,
});

it("offers the terminals of a script's commands where they have some", () => {
  const calls = [made(1, { command: "ls", at: "workspace" }), made(2, { command: "ls" })];
  const script = { name: "codemode", arguments: { code: "" }, calls };
  const pressed = (hasEnvironments: boolean) => {
    const { buttons, came } = opened(script, hasEnvironments);
    for (const button of buttons.filter(({ textContent }) => textContent === "ls")) {
      button.click();
    }
    return came;
  };
  expect(pressed(false)).toEqual([]);
  expect(pressed(true)).toEqual(["terminal of c/2"]);
});

const terminalOf = (callId: string): Terminal.Terminal => ({
  id: Terminal.TerminalId.make("00000000-0000-4000-8000-000000000002"),
  environmentId: EnvironmentId.make("00000000-0000-4000-8000-000000000003"),
  projectId: ProjectId.make("00000000-0000-4000-8000-000000000004"),
  threadId: THREAD,
  callId: CallId.make(callId),
  title: "sleep 60",
  state: "running",
  exitCode: null,
});

const TURNS = [
  turnOf([
    { position: 1, createdAt: 0, content: { _tag: "User", text: "go" } },
    {
      position: 2,
      createdAt: 0,
      content: {
        _tag: "Assistant",
        text: "",
        thinking: "",
        toolCalls: [{ callId: CallId.make("c"), name: "bash", arguments: { command: "sleep 60" } }],
        error: null,
      },
    },
  ]),
];

/** Which terminal is shown for a call, and which call in the conversation. */
async function shownFor(callId: string) {
  const shown: Array<string | null> = [];
  await Effect.runPromise(
    openCommand(THREAD, TURNS, CallId.make(callId), (terminal) => {
      shown.push(terminal.callId);
    }),
  );
  return { shown, wanted: wantedInThread.get(THREAD)?.place };
}

it("shows the terminal of a command, and the command in the conversation where there is none", async () => {
  terminals = [terminalOf("c")];
  expect(await shownFor("c")).toEqual({ shown: ["c"], wanted: undefined });
  terminals = [terminalOf("another")];
  const command = { _tag: "Call", position: 2, callId: CallId.make("c") };
  expect(await shownFor("c")).toEqual({ shown: [], wanted: command });
  // Of a script's command there is only the script.
  wantedInThread.done(THREAD);
  expect(await shownFor("c/1")).toEqual({ shown: [], wanted: command });
  wantedInThread.done(THREAD);
  terminals = undefined;
  expect(await shownFor("c")).toEqual({ shown: [], wanted: command });
});
