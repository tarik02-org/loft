import { APART_PATH, apartPolicy } from "@loft/domain/apart";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import APART from "./apart.browser.js" with { type: "text" };

// As a module, so that the scripts of the page that is written there may call theirs as they like.
const PAGE = `<!doctype html><meta charset="utf-8"><title>Loft</title><script type="module">${APART}</script>`;

/** The frame says beside this whether what is written there may print. */
const POLICY = apartPolicy({ sandbox: ["allow-modals"], framedBy: "'self'" });

/** An empty page, for one that is not Loft's: `@loft/domain/apart`. */
export const apartRoute = HttpRouter.add(
  "GET",
  APART_PATH,
  HttpServerResponse.text(PAGE, {
    contentType: "text/html; charset=utf-8",
    headers: {
      "content-security-policy": POLICY,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  }),
);
