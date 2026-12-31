import cluster from "node:cluster";
import { createRequire } from "node:module";
import { getAsset, getRawAsset } from "node:sea";

/** What is in the binary, by its name there. */
export const textOf = (name: string): string => getAsset(name, "utf8");
export const bytesOf = (name: string): Uint8Array => new Uint8Array(getRawAsset(name));

/** The file that this binary was started for by itself, as `NodeCluster.start` does with what runs in it. */
export const startedFor: string | undefined = cluster.isWorker ? process.argv.at(-1) : undefined;

/** The file of the binary. */
export const program = process.execPath;
/** As Node.js calls the system. */
export const { platform } = process;
/** The number of its user; none on Windows. */
export const user = (): number | undefined => process.getuid?.();

/** What this process ends with once all is said. */
export const endWith = (code: number): void => {
  process.exitCode = code;
};

/** Runs a file in this process. */
export const runHere = (file: string): void => {
  createRequire(file)(file);
};
