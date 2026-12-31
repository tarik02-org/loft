import * as Layer from "effect/Layer";

import { Site } from "../../../src/site/Site.ts";

export const ORIGIN = "https://loft.example.com";
export const VISITOR = { address: "192.0.2.1", userAgent: "A browser" };

/** Loft at one address, whoever asks. */
export const SiteHere = Layer.mock(Site, {
  home: ORIGIN,
  publicHome: ORIGIN,
  originOf: () => ORIGIN,
  calledAt: () => undefined,
  isOwn: () => true,
  besides: () => ORIGIN,
  visitorOf: () => VISITOR,
  cookie: { name: "loft", secure: true },
});
