import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

const MAX_LENGTH = 64;
const HASH_LENGTH = 16;
/** A server's part, with "-" and never "_", for which that stands. So the first "__" always is the one between the two. */
const SERVER = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const TOOL = /^[A-Za-z0-9_-]+$/;
const spelled = (name: string) => name.replaceAll(/[^A-Za-z0-9_]/g, "_");
const HASHED = /_[0-9a-f]{16}$/;

/**
 * A name for a tool that models take and that a script can write, from what the person calls the server and the tool's
 * name, with "_" for each "-". Two tools never get the same: where a name could be that of another tool of the server
 * (`others`), has to be changed further to fit, or could be read in two ways, a hash of both parts is added.
 */
export const toolSlug = Effect.fn("toolSlug")(function* (server: string, tool: string, others: Iterable<string> = []) {
  const slug = `${spelled(server)}__${spelled(tool)}`;
  const isShared = spelled(tool) !== tool && [...others].some((one) => one !== tool && spelled(one) === spelled(tool));
  if (SERVER.test(server) && TOOL.test(tool) && !isShared && !HASHED.test(tool) && slug.length <= MAX_LENGTH) {
    return slug;
  }
  const bytes = new TextEncoder().encode(JsonText.of([server, tool]));
  const digest = yield* (yield* Digest.Digest).digestHex(Digest.sha256, bytes);
  const hash = digest.slice(0, HASH_LENGTH);
  return `${slug.slice(0, MAX_LENGTH - HASH_LENGTH - 1)}_${hash}`;
});
