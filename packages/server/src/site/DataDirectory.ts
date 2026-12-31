import * as Context from "effect/Context";

/** The folder for all that is not in the database, and for the database itself where there is no other. */
export class DataDirectory extends Context.Service<
  DataDirectory,
  {
    /** Absolute, without a slash at its end. The folder is there. */
    readonly path: string;
  }
>()("@loft/server/site/DataDirectory") {}
