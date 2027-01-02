import { mimeTypeOf } from "@loft/domain/mimeType";
import type { Folds } from "@loft/domain/Repository";

/** What `.gitattributes` says of a file, in the words of `git check-attr`: `set`, `unset` or a value. */
export type Attributes = ReadonlyMap<string, string>;

/** Those that say whether somebody has to read a file. `binary` stands for `-diff` as well. */
export const ASKED = ["linguist-generated", "gitlab-generated", "linguist-vendored", "diff", "binary"] as const;

/** What GitHub folds without being told, as far as package managers write it. */
const LOCKFILES = new Set([
  ".terraform.lock.hcl",
  "bun.lock",
  "bun.lockb",
  "Cargo.lock",
  "composer.lock",
  "deno.lock",
  "esy.lock",
  "flake.lock",
  "glide.lock",
  "Gopkg.lock",
  "MODULE.bazel.lock",
  "npm-shrinkwrap.json",
  "Package.resolved",
  "package-lock.json",
  "pdm.lock",
  "Pipfile.lock",
  "pixi.lock",
  "pnpm-lock.yaml",
  "poetry.lock",
  "uv.lock",
  "yarn.lock",
]);

const isOn = (said: string | undefined) => said === "set" || said === "true";
const isOff = (said: string | undefined) => said === "unset" || said === "false";
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Why a file is folded at first, if it is. What a repository says goes before what its host or Loft takes it for. */
export const foldsOf = (path: string, says: Attributes, byHost?: Folds): Folds | undefined => {
  const generated = says.get("linguist-generated") ?? says.get("gitlab-generated");

  if (isOn(generated)) {
    return "generated";
  }
  if (isOn(says.get("linguist-vendored"))) {
    return "vendored";
  }
  // Said of pictures, it is only that they are no text.
  if (says.get("diff") === "unset" && !isOn(says.get("binary")) && !mimeTypeOf(path).startsWith("image/")) {
    return "noDiff";
  }
  if (isOff(generated)) {
    return undefined;
  }

  return byHost ?? (LOCKFILES.has(nameOf(path)) ? "generated" : undefined);
};
