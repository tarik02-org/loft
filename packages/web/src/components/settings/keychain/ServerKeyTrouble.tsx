import type { ServerKey } from "@loft/domain/Secret";
import { Note } from "@loft/ui/notes";
import * as Plural from "@loft/utils/Plural";

import { useServerKey } from "@loft/client/queries/credentials";

const FILES: Readonly<Record<Exclude<ServerKey["file"], "same">, string>> = {
  missing:
    "This file is missing. Loft's server still has the key in memory. Restore the file from a backup before the server stops, or nothing here can be read again.",
  another:
    "This file has a different key than the one the server is using. Restore the previous file, or nothing here can be read after a restart.",
};

/** What is wrong with the key that opens all others; nothing while all is well. */
export function ServerKeyTrouble() {
  const { data: key } = useServerKey();
  if (key === undefined) {
    return null;
  }
  const { path, file, seals } = key;
  const closed = seals.reduce((sum, one) => sum + one.closed, 0);
  const isLost = closed > 0 && seals.every((one) => one.closed === one.count);
  return (
    <>
      {file !== "same" && (
        <Note isFramed tone="bad" role="alert">
          <code className="font-mono text-xs">{path}</code>: {FILES[file]}
        </Note>
      )}
      {closed > 0 && (
        <Note isFramed tone="bad" role="alert">
          <code className="font-mono text-xs">{path}</code>{" "}
          {isLost
            ? "can't decrypt anything here. The file was probably lost, and the server created a new one. Restore the previous file and restart Loft."
            : `can't decrypt ${Plural.count(closed, "credential")} here, because another key was used. Restore that key's file, or enter them again.`}
        </Note>
      )}
    </>
  );
}
