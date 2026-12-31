import type { FileContext } from "./onFiles.ts";
import { RemoteExecutionEnv } from "@earendil-works/pi-env";
import type { Connection } from "@earendil-works/pi-env";
import type { FileSearchOptions, ListFilesOptions } from "@earendil-works/pi-durable/env";

interface FilesBesideOptions {
  readonly id: string;
  readonly cwd: string;
  readonly connection: Connection;
  /** Of what reads beside the sandbox. */
  readonly beside: Connection;
  /** Whether only that sees what a path names. */
  readonly isBeside: (path: string) => boolean;
}

/** The files of a computer whose sandbox began before some of them were given. These are read beside it. */
export class FilesBeside extends RemoteExecutionEnv {
  readonly #within: RemoteExecutionEnv;
  readonly #beside: RemoteExecutionEnv;
  readonly #isBeside: FilesBesideOptions["isBeside"];

  constructor({ id, cwd, connection, beside, isBeside }: FilesBesideOptions) {
    super({ id, cwd, connection });
    this.#within = new RemoteExecutionEnv({ id, cwd, connection });
    this.#beside = new RemoteExecutionEnv({ id, cwd, connection: beside });
    this.#isBeside = isBeside;
  }

  #at(path: string) {
    return this.#isBeside(path) ? this.#beside : this.#within;
  }

  override readTextFile(path: string, context: FileContext) {
    return this.#at(path).readTextFile(path, context);
  }
  override readBinaryFile(path: string, context: FileContext) {
    return this.#at(path).readBinaryFile(path, context);
  }
  override openBinaryReader(path: string, options: { noFollow?: boolean } | undefined, context: FileContext) {
    return this.#at(path).openBinaryReader(path, options, context);
  }
  override openTextLineReader(path: string, context: FileContext) {
    return this.#at(path).openTextLineReader(path, context);
  }
  override readTextLines(path: string, options: { maxLines?: number } | undefined, context: FileContext) {
    return this.#at(path).readTextLines(path, options, context);
  }
  override fileInfo(path: string, context: FileContext) {
    return this.#at(path).fileInfo(path, context);
  }
  override listDir(path: string, context: FileContext) {
    return this.#at(path).listDir(path, context);
  }
  override listFiles(path: string, options: ListFilesOptions | undefined, context: FileContext) {
    return this.#at(path).listFiles(path, options, context);
  }
  override openFileSearch(path: string, options: FileSearchOptions | undefined, context: FileContext) {
    return this.#at(path).openFileSearch(path, options, context);
  }
  override openDirReader(path: string, context: FileContext) {
    return this.#at(path).openDirReader(path, context);
  }
  override canonicalPath(path: string, context: FileContext) {
    return this.#at(path).canonicalPath(path, context);
  }
  override exists(path: string, context: FileContext) {
    return this.#at(path).exists(path, context);
  }
}
