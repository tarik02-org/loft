import * as Pause from "@loft/utils/Pause";

/** For what goes on by itself for days: sooner at first, then every minute until the server is back. */
export const retries = Pause.growing({ first: "1 second", longest: "1 minute" });
