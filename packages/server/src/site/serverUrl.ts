import * as Context from "effect/Context";

/** The files beside the server on disk when the server itself is compiled into an executable. */
export const ServerUrl = Context.Reference<URL | undefined>("@loft/server/ServerUrl", {
  defaultValue: () => undefined,
});
