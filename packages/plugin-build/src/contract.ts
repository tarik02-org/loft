/** Of which there may be only one, so that a copy in the plugin would be another thing than what Loft knows. */
const isOfLoft = (name: string) => /^(?:effect|@effect\/platform-node|@loft\/[^/]+)(?:\/|$)/.test(name);
/**
 * What another plugin has for others. Each that uses it has a copy: services are found by the keys of their tags and
 * errors are known by their names, so nobody has to have the very module of the plugin that runs, or be loaded anew with it.
 */
const isOfOthers = (name: string) => /^@loft\/plugin-[^/]+\/contract\//.test(name);

/** What a build knows, as far as it is asked here. */
interface Resolving {
  readonly resolve: (name: string, importer: string, options: { readonly skipSelf: true }) => Promise<unknown>;
}

/**
 * Leaves what Loft shares with a half of a plugin to Loft, and says so of what it does not share, and of what is not
 * there at all. For any build with Rolldown, or Vite.
 */
export const contract = (names: ReadonlyArray<string>, note: (name: string) => void = () => {}) => {
  const shared = new Set(names);
  return {
    name: "loft-contract",
    resolveId: {
      order: "pre" as const,
      // What lies beside its importer is never asked for here: a library of icons has thousands of these, and for each the
      // build would wait until this thread has its turn.
      filter: { id: { include: [/^[^.]/, /\.node$/], exclude: /^node:/ } },
      // oxlint-disable-next-line effecttsgo/async-function -- Rolldown calls it, and waits for a promise.
      async handler(this: Resolving, name: string, importer: string | undefined) {
        // As in the bundle of Loft: nobody has built these, and the libraries that look for one do without it.
        if (name.endsWith(".node")) {
          return { id: name, external: true };
        }
        if (importer === undefined) {
          return null;
        }
        if (shared.has(name)) {
          note(name);
          return { id: name, external: true };
        }
        if (isOfLoft(name) && !isOfOthers(name)) {
          throw new Error(`${name} is not in the contract of plugins, and is imported by ${importer}`);
        }
        if ((await this.resolve(name, importer, { skipSelf: true })) === null) {
          // A library may do without a package, and looks itself whether that is there.
          if (importer.includes("/node_modules/")) {
            return { id: name, external: true };
          }
          throw new Error(`${name} is not installed, and is imported by ${importer}`);
        }
        return null;
      },
    },
  };
};
