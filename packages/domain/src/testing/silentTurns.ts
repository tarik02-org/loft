import { CallId } from "../CallId.ts";
import { withoutNothing } from "../quietEnd.ts";
import type { AssistantItem, OutcomeItem, ToolCall, ToolResultItem, UserItem } from "../Thread.ts";

// A thread whose agent has a server run beside it, turn by turn. The server's test makes these turns of what an engine
// tells, and the client's draws them: neither may have others than the other.

const says = (text: string, toolCalls: ReadonlyArray<ToolCall> = []): AssistantItem =>
  withoutNothing({ _tag: "Assistant", text, thinking: "", toolCalls, error: null });
const SERVER = { callId: CallId.make("serves"), name: "bash" };
const outcome = (state: OutcomeItem["state"], text: string): OutcomeItem => ({
  _tag: "Outcome",
  ...SERVER,
  call: "call-1",
  state,
  text,
});
const wrote = (text: string): UserItem => ({ _tag: "User", text });

export type SilentTurn = readonly [
  first: UserItem | OutcomeItem,
  ...rest: ReadonlyArray<AssistantItem | ToolResultItem>,
];
export const SILENT_TURNS: ReadonlyArray<SilentTurn> = [
  [
    wrote("serve it"),
    says("", [{ ...SERVER, arguments: { command: "serve", background: true } }]),
    { _tag: "ToolResult", ...SERVER, text: "It goes on beside you as call-1", isError: false, left: "goesOn" },
    says("It runs"),
  ],
  [outcome("silent", "call-1 printed nothing for 10 minutes"), says("<nothing />")],
  [wrote("and now?"), says("It still runs")],
  [outcome("silent", "call-1 printed nothing for 70 minutes"), says("<nothing />")],
  [outcome("done", "stopped by itself"), says("The server has ended")],
];
