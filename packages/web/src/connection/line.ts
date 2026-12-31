/** Not in every browser, nor in the types of TypeScript: https://wicg.github.io/netinfo */
interface NetworkInformation {
  readonly saveData?: boolean;
  /** How fast it is, by what it is like: `4g` is also said of all that is faster. */
  readonly effectiveType?: string;
}

declare global {
  interface Navigator {
    readonly connection?: NetworkInformation;
  }
}

/** Whether something may be fetched that nobody has asked for yet. Where the browser does not say, it may. */
export const isLineGood = (): boolean => {
  const { connection } = navigator;
  return connection?.saveData !== true && (connection?.effectiveType ?? "4g") === "4g";
};
