import { FILES } from "@loft/domain/PluginBuild";

/**
 * What `packPlugin` takes from the folder that a plugin was built into, whoever built it: `docs/plugins/publishing.md`
 * says it to authors. All but the first is there only if there is such a thing.
 */
export const BUILT = {
  /** The half in the server, in one file. */
  server: FILES.server,
  /** The half in the app: files with a hash in their names, and the one to begin with is `plugin-<hash>.js`. */
  web: "web",
  notices: FILES.notices,
} as const;
