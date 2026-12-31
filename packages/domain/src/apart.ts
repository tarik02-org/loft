import * as Schema from "effect/Schema";

// A page that is not Loft's, such as one that an agent made, is drawn in a frame of its own. That begins as an empty page
// of the server, which has a policy of its own: one that is given as `srcdoc` or as a blob would have that of the app, and
// none of its scripts would run.

/** The empty page. It writes into itself what it is given. */
export const APART_PATH = "/api/apart";

/**
 * What a page that is not Loft's may do, as a policy: its scripts run, it is of no address, so Loft takes it for a stranger,
 * and it loads only what it has in itself.
 */
export const apartPolicy = ({
  sandbox,
  framedBy,
}: {
  /** What it may do beside running scripts, by the words that `sandbox` has for it. */
  readonly sandbox: ReadonlyArray<string>;
  readonly framedBy: "'self'" | "'none'";
}): string =>
  [
    ["sandbox allow-scripts", ...sandbox].join(" "),
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
    "style-src 'unsafe-inline' data: blob:",
    ...["worker-src", "img-src", "media-src", "font-src", "connect-src"].map((kind) => `${kind} data: blob:`),
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${framedBy}`,
  ].join("; ");

/** What the app tells the frame, once that is ready. */
export interface ToApart {
  /** All of the page: nothing is loaded for it. */
  readonly page: string;
  /** A style sheet that the page finds there, and can say otherwise. */
  readonly style: string;
  /** How far it is scrolled, in pixels. */
  readonly top: number;
  /** Whether it is only there to be printed. */
  readonly isPrinted: boolean;
}

/** What the frame tells the app. The page itself can say all of this too. */
export const FromApart = Schema.Union([
  Schema.TaggedStruct("Ready", {}),
  Schema.TaggedStruct("Drawn", {}),
  Schema.TaggedStruct("Scrolled", { top: Schema.Finite }),
  /** Somebody has pressed a link that leads outside. */
  Schema.TaggedStruct("Link", { href: Schema.String }),
]);
export type FromApart = typeof FromApart.Type;
