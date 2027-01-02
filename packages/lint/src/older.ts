/**
 * Files that were there before `makers-by-fn` and `services-by-name`, which pass over them. The lists only get shorter:
 * `pnpm check` refuses a file that `master` does not have in them, and the rules one that has nothing left to mend.
 *
 * `node packages/ci/src/services/main.ts <files>` mends most of it, and takes them out.
 */

/** `makers-by-fn` */
export const OLDER_MAKERS: ReadonlySet<string> = new Set([]);

/**
 * `services-by-name`, and `effect-fn-opportunity` of Effect. These put something of their own into a service of Effect,
 * and hand on all else of it as it comes: one by one, what a later version of Effect adds would be lost without a word.
 */
export const OLDER_SERVICES: ReadonlySet<string> = new Set([
  "packages/server/src/cluster/transport.ts",
  "packages/server/src/rpc/serveRpcs.ts",
  "packages/server/src/rpc/sharedConnection.ts",
]);
