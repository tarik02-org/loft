import { COPY_UP_TO_MB } from "@loft/domain/FileSettings";
import { isGiven, ticketOf } from "@loft/domain/Computer";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { Catalog } from "../catalog/Catalog.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { EnvironmentFiles } from "../environments/EnvironmentFiles.ts";
import { Machines } from "../machines/Machines.ts";
import { Attachments } from "./Attachments.ts";
import { fileThere } from "./fileThere.ts";
import { isCopied } from "./isCopied.ts";
import { mimeTypeOf } from "@loft/domain/mimeType";

/** How long a computer has to say something of the file. Then it is uploaded. */
const PATIENCE = Duration.seconds(5);
/** Until it is looked again whether a computer has said what it gives. */
const AGAIN = Duration.millis(50);

interface Dropped {
  readonly environmentId: EnvironmentId;
  readonly path: string;
  /** As the page sees it. */
  readonly size: number;
  /** Whether that was done just now. */
  readonly isGiven?: boolean;
}

/**
 * Links to a file that somebody dropped on the computer where it is, if agents have it there and it is too large to be
 * copied. Whatever stands in the way, nothing is lost: it is uploaded then.
 */
export const makeLinkInPlace = Effect.fn("makeLinkInPlace")(function* () {
  const attachments = yield* Attachments;
  const catalog = yield* Catalog;
  const computers = yield* ComputerLinks;
  const files = yield* EnvironmentFiles;
  const machines = yield* Machines;

  const isThere = Effect.fnUntraced(function* ({ environmentId, path }: Dropped) {
    const computer = (yield* computers.list).find((one) => one.environmentId === environmentId);
    return (
      computer !== undefined &&
      (isGiven(computer.rules ?? { folders: [] }, path) || ticketOf(computer.tickets, path) !== undefined)
    );
  });

  return Effect.fn("linkInPlace")(function* (dropped: Dropped) {
    const { environmentId, path, size } = dropped;
    const environment = yield* catalog.environment(environmentId);
    const name = path.split(/[/\\]/).at(-1) ?? path;
    const shown = { name, mimeType: mimeTypeOf(name), size };
    const upTo = ((yield* catalog.settings).files?.copyUpToMb ?? COPY_UP_TO_MB) * 1024 * 1024;
    if (environment.target._tag !== "Computer" || isCopied(shown, yield* machines.copies(environment), upTo)) {
      return null;
    }
    const has = isThere(dropped);
    const isKnown = yield* dropped.isGiven === true
      ? has.pipe(
          Effect.repeat({ until: (known) => known, schedule: Schedule.spaced(AGAIN) }),
          Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.succeed(false) }),
        )
      : has;
    if (!isKnown) {
      return "NotGiven" as const;
    }
    const there = yield* fileThere(files, environment, path).pipe(
      Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.undefined }),
      Effect.orElseSucceed(() => undefined),
    );
    // Another one of this path would not be what the person sees.
    return there === undefined || there.size !== size
      ? null
      : yield* attachments.link({ ...shown, environment, path, modifiedAt: there.modifiedAt }, null);
  });
});
