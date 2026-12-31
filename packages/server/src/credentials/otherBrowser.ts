import { cameBackWith } from "@loft/domain/wayBack";
import type { SignInKind } from "@loft/domain/wayBack";
import { plainPage } from "@loft/plugin/server/plainPage";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { originNow } from "../site/originNow.ts";
import { knownBrowser, UNTOLD } from "./signInBrowser.ts";
import type { SignedInTo } from "./startedSignIns.ts";
import { makeStartedSignIns } from "./startedSignIns.ts";

const KINDS: Readonly<Record<SignedInTo["_tag"], SignInKind>> = { McpServer: "mcp", Service: "service" };

const shown = (page: string) =>
  HttpServerResponse.text(page, {
    contentType: "text/html; charset=utf-8",
    headers: { ...UNTOLD, "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });

/**
 * What a browser is shown that comes back from a page, and is not the one that began: that alone can finish. Nothing for
 * the right one, and where nobody has begun anything. The desktop app is led to by a link, with what the browser has.
 */
export const otherBrowser = Effect.fnUntraced(function* (of: SignedInTo["_tag"], callback: URLSearchParams) {
  const { begunElsewhere } = yield* makeStartedSignIns();
  const begun = yield* begunElsewhere(of, callback, yield* knownBrowser(of));
  const came = cameBackWith(callback);
  if (begun === undefined || came === undefined) {
    return undefined;
  }
  if (!begun.isFromShell) {
    return shown(
      plainPage({
        hasMark: true,
        title: "You started this sign-in in another browser",
        body: "<p>Copy the address of this page, then paste it in Loft in that browser.</p>",
      }),
    );
  }
  const { host } = new URL(yield* originNow);
  // Its parts are encoded, but for what is between them.
  const link = `loft://${host}/sign-in/${KINDS[of]}?${came}`.replaceAll("&", "&amp;");
  return shown(
    plainPage({
      hasMark: true,
      title: "Return to Loft to finish signing in",
      head: `<meta http-equiv="refresh" content="0;url=${link}">`,
      body: `<a href="${link}">Open Loft</a><p>Or copy the address of this page and paste it in Loft.</p>`,
    }),
  );
});
