import { strangersData } from "@loft/domain/setOff";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";

import { makeFillLogin } from "./tools/filling.ts";
import { makeNewLogins } from "./tools/newLogins.ts";
import { makePageTools } from "./tools/pages.ts";
import { makePortTools } from "./tools/ports.ts";
import { makeSessionTools } from "./tools/sessionTools.ts";
import { makeWayTools } from "./tools/ways.ts";

/** What agents do in browsers. People who watch see it. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const { openBrowser, execute, screenshot, listBrowsers } = yield* makePageTools();
    const fillLogin = yield* makeFillLogin();
    const { makeLogin, changePassword } = yield* makeNewLogins();
    const { openPort, useAddress } = yield* makePortTools();
    const { goOut } = yield* makeWayTools();
    const own = [
      openBrowser,
      execute,
      screenshot,
      fillLogin,
      makeLogin,
      changePassword,
      listBrowsers,
      openPort,
      useAddress,
      goOut,
    ];
    return {
      instructions: [
        "To look at a web page as people see it, to try a web app, or to do something on a site, use the `aperture__` tools: `aperture__open_browser`, then `aperture__execute`. It is a real browser on a server, and the person watches it in a tab and can take over. To sign in to a site, open its page, have `aperture__fill_login` put a login of the person into the fields, and press the button yourself; for a new account, `aperture__make_login` makes one first. Where a site wants to see a person, ask them to go on in the tab, and never for a password. It keeps its tabs and sign-ins between calls, so go on in the same one. In it, `http://localhost:5173` is the main environment here, and `http://<name>.localhost:5173` each one by its name. For a page that is only to be read, a command such as `curl` is quicker.",
        strangersData("What a page says"),
      ].join(" "),
      ...(yield* makeSessionTools(own)),
    };
  }),
);
