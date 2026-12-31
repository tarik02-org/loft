import { purposeOf } from "@loft/domain/callName";
import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLooks } from "@loft/plugin/client/Calls";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Schema from "effect/Schema";

type Call = Parameters<Parameters<typeof callLabel>[1]>[0];
const lineIn = (call: Call, name: string) => {
  const text = textIn(call, name);
  return text === undefined ? undefined : Excerpt.line(text);
};
const portOf = ({ arguments: { port } }: Call) => (typeof port === "number" ? `port ${port}` : "a port");

const isFile = Schema.is(Schema.Struct({ at: Schema.optionalKey(Schema.String), path: Schema.String }));

/** What an agent did in browsers, in words. */
export const CALLS: CallLooks = {
  icon: "globe",
  kind: "page",
  together: (count) => (count === 1 ? "Used a browser" : `Used a browser ${count} times`),
  scripts: {
    aperture__execute: ({ arguments: { tab, browser, to, timeout } }) => [
      ...(typeof tab === "number" ? [`Tab ${tab}`] : []),
      ...(typeof browser === "string" ? [`Browser ${browser}`] : []),
      ...(isFile(to) ? [`To ${to.at === undefined ? to.path : `${to.at}:${to.path}`}`] : []),
      ...(typeof timeout === "number" ? [`Timeout ${timeout}s`] : []),
    ],
  },
  labels: {
    aperture__open_browser: callLabel(
      callVerbs("Opening", "Opened", "Didn't open", "opening"),
      (call) => lineIn(call, "url") ?? "a browser",
    ),
    aperture__execute: callLabel(callVerbs("Working in", "Worked in", "Failed in", "working in"), (call) => {
      const purpose = purposeOf(textIn(call, "code") ?? "");
      return `a browser${purpose === undefined ? "" : `: ${purpose}`}`;
    }),
    aperture__screenshot: callLabel(
      callVerbs("Looking at", "Looked at", "Didn't look at", "looking at"),
      () => "a page in a browser",
    ),
    aperture__recording: callLabel(
      callVerbs("Working on", "Worked on", "Failed to work on", "working on"),
      (call) => `a browser recording: ${lineIn(call, "action") ?? "record"}`,
    ),
    aperture__download_recording: callLabel(
      callVerbs("Saving", "Saved", "Didn't save", "saving"),
      ({ arguments: { to } }) => (isFile(to) ? `a browser recording to ${to.path}` : "a browser recording"),
    ),
    aperture__files: callLabel(
      callVerbs("Working with", "Worked with", "Failed to use", "working with"),
      () => "browser files",
    ),
    aperture__list_browsers: callLabel(
      callVerbs("Looking at", "Looked at", "Didn't look at", "looking at"),
      () => "which browsers there are",
    ),
    aperture__fill_login: callLabel(
      callVerbs("Filling in", "Filled in", "Didn't fill in", "filling in"),
      (call) => lineIn(call, "login") ?? "a login",
    ),
    aperture__make_login: callLabel(callVerbs("Making", "Made", "Didn't make", "making"), () => "a login for a site"),
    aperture__change_password: callLabel(
      callVerbs("Changing", "Changed", "Didn't change", "changing"),
      () => "the password of a login",
    ),
    aperture__open_port: callLabel(
      callVerbs("Opening", "Opened", "Didn't open", "opening"),
      (call) => `${portOf(call)} to its browsers`,
    ),
    aperture__use_address: (shown) =>
      callLabel(
        shown.call.arguments["ends"] === true
          ? callVerbs("Giving up", "Gave up", "Didn't give up", "giving up")
          : callVerbs("Leading", "Led", "Didn't lead", "leading"),
        (call) => {
          const address = lineIn(call, "address");
          return address === undefined || call.arguments["ends"] === true ? address : `${address} to ${portOf(call)}`;
        },
      )(shown),
    aperture__go_out_through: callLabel(
      callVerbs("Sending its browsers through", "Sent its browsers through", "Didn't send its browsers through"),
      (call) => lineIn(call, "through"),
    ),
  },
};
