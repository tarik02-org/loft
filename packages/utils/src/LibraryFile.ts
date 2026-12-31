/** Of a file in a library the library and the file: `effect/rpc/RpcClient`. Nobody has its lines at hand. */
export const nameOf = (path: string): string | undefined => {
  const [, ...within] = path.split("/node_modules/");
  return within
    .at(-1)
    ?.replace(/^((?:@[^/]+\/)?[^/]+)\/dist\//, "$1/")
    .replace(/\.[cm]?[jt]sx?$/, "");
};
