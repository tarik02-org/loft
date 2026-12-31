import type { Context, ESTree, Visitor } from "vite-plus/lint/plugins";

type ImportNode =
  | ESTree.ImportDeclaration
  | ESTree.ExportNamedDeclaration
  | ESTree.ExportAllDeclaration
  | ESTree.ImportExpression;

interface Import {
  readonly node: ImportNode;
  /** As it is written: `../threads/Threads.ts`, `#/queries/keys.ts`, `@loft/ui/Tip`. */
  readonly from: string;
  readonly isOfTypes: boolean;
}

const isOfTypes = (node: ImportNode): boolean =>
  node.type === "ImportDeclaration"
    ? node.importKind === "type"
    : node.type !== "ImportExpression" && node.exportKind === "type";

/** Looks at whatever a module takes from others, also what it hands on, and what it loads later. */
export const onImports = (look: (taken: Import) => void): Visitor => {
  const visit = (node: ImportNode) => {
    if (node.source?.type === "Literal" && typeof node.source.value === "string") {
      look({ node, from: node.source.value, isOfTypes: isOfTypes(node) });
    }
  };
  return {
    ImportDeclaration: visit,
    ExportNamedDeclaration: visit,
    ExportAllDeclaration: visit,
    ImportExpression: visit,
  };
};

/** Where a file is in the repository, such as `packages/server/src/main.ts`. */
export const fileOf = ({ filename, cwd }: Context): string => {
  const file = filename.replaceAll("\\", "/");
  const root = `${cwd.replaceAll("\\", "/")}/`;
  return file.startsWith(root) ? file.slice(root.length) : file;
};

/** What is only for tests, whatever it lies beside. */
export const isForTests = (file: string): boolean =>
  /^(?:packages|plugins)\/[^/]+\/(?:test|src\/testing)\/|\.test\.tsx?$|\/[A-Z]\w*Test\.ts$/.test(file);

/** Where a relative import leads to in the repository. */
export const targetOf = (file: string, from: string): string => new URL(from, `file:///${file}`).pathname.slice(1);
