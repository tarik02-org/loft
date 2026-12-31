import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks, CallVerbs, ShownCall } from "@loft/plugin/client/Calls";

/** With the host that it was on: `Ran uptime on web-1`. */
const on = (verbs: CallVerbs, argument: string, joint = "on") =>
  callLabel(verbs, (call: ShownCall["call"]) => {
    const [what, host] = [textIn(call, argument), textIn(call, "host")];
    return what === undefined || host === undefined ? undefined : `${what} ${joint} ${host}`;
  });

/** What an agent did on hosts, in words. */
export const CALLS: CallLooks = {
  icon: "terminal",
  kind: "host",
  together: (count) => (count === 1 ? "Worked on a host" : `Worked on hosts ${count} times`),
  labels: {
    ssh__hosts: () => "Looked at its hosts",
    ssh__run: on(callVerbs("Running", "Ran", "Didn't run", "running"), "command"),
    ssh__read: on(callVerbs("Reading", "Read", "Didn't read", "reading"), "path"),
    ssh__write: on(callVerbs("Writing", "Wrote", "Didn't write", "writing"), "path"),
    ssh__upload: on(callVerbs("Copying", "Copied", "Didn't copy", "copying"), "from", "to"),
    ssh__download: on(callVerbs("Copying", "Copied", "Didn't copy", "copying"), "path", "from"),
  },
};
