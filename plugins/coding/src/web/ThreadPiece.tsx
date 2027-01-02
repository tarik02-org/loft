import { LINES } from "@loft/plugin/client/lineComments";
import { useLines } from "@loft/plugin/web/Lines";
import { CodePiece, pieceOf } from "@loft/ui/CodePiece";
import { InlineButton } from "@loft/ui/button";
import { useMemo } from "react";

import { useFiles } from "../client/coding.ts";
import type { Pull, PullFile } from "../contract/Forge.ts";
import { ThreadHead } from "./ThreadHead.tsx";
import { patchOf } from "../client/patchOf.ts";
import type { Discussion } from "../client/reviews.ts";
import { useChangesOf } from "../client/changesOf.ts";

interface ThreadPieceProps {
  readonly pull: Pull;
  readonly thread: Discussion;
}

/** The code as it was when somebody said something of it, or as it is now where the host does not keep that. */
export function ThreadPiece({ pull, thread }: ThreadPieceProps) {
  const { path, line, side, hunk, place: inPicture, isOnFile = false } = thread;
  const { wanted: wantedLines } = useLines();
  const of = useChangesOf(pull);
  const { data: files } = useFiles(pull.ref, pull.commit, !isOnFile && hunk === undefined && line !== null);
  const now = files?.find((file) => file.path === path);
  const piece = useMemo(() => {
    if (isOnFile) {
      return undefined;
    }
    const file: PullFile = { path, from: null, kind: "Modified", added: null, removed: null, patch: hunk ?? null };
    return hunk !== undefined
      ? // It ends with the line.
        pieceOf(file, patchOf(file), undefined)
      : now === undefined || line === null
        ? undefined
        : pieceOf(now, patchOf(now), { side, number: line });
  }, [path, hunk, now, line, side, isOnFile]);
  const place =
    inPicture !== undefined
      ? ({ _tag: "Place", place: inPicture } as const)
      : isOnFile
        ? ({ _tag: "File" } as const)
        : piece?.lines;
  return (
    <>
      <ThreadHead thread={thread}>
        {place !== undefined && (
          <InlineButton
            tone="muted"
            onClick={() => {
              wantedLines.want(LINES, { of, path, ...place });
            }}
          >
            Open in Code
          </InlineButton>
        )}
      </ThreadHead>
      {piece !== undefined && <CodePiece path={path} rows={piece.rows} />}
    </>
  );
}
