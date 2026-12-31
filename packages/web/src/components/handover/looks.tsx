import { RECORD, RETURN, RecordDetails } from "@loft/domain/Handover";
import { PluginId } from "@loft/domain/Plugin";
import type { HandoverLook } from "@loft/plugin/web/Handover";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";

import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { lookedOf } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";

const decodeRecord = Schema.decodeUnknownOption(RecordDetails);

/** Loft's own ways look as those of plugins do. */
const OWN: ReadonlyArray<HandoverLook> = [
  {
    id: RECORD,
    Before: ({ engine, details }) => (
      <>
        <strong className="font-medium">{engine}</strong>{" "}
        {Option.exists(decodeRecord(details), ({ isWhole }) => isWhole)
          ? "gets the whole thread as text"
          : "gets the start, your messages, the latest part and a short version of the rest"}
      </>
    ),
    Note: ({ engine, because }) =>
      because === "lost"
        ? `${engine} lost its session and continues from this thread`
        : `${engine} continues from this thread`,
  },
  {
    id: RETURN,
    Before: ({ engine }) => (
      <>
        <strong className="font-medium">{engine}</strong> picks up where it left off and gets what it missed
      </>
    ),
    Note: ({ engine }) => `${engine} picks up where it left off and knows what it missed`,
  },
];
const LOFT = PluginId.make("loft");

/** `<plugin>/<id>`, or one of Loft's own. */
const lookOf = (contributed: ReadonlyArray<Contributed>, way: string) => {
  const own = OWN.find(({ id }) => id === way);
  return own !== undefined
    ? { plugin: LOFT, look: own }
    : lookedOf(contributed, "handover").flatMap(({ plugin, thing }) =>
        `${plugin}/${thing.id}` === way ? [{ plugin, look: thing }] : [],
      )[0];
};

export interface LookedProps {
  /** Its ID; nothing where nobody has written down which one it was. */
  readonly way: string | undefined;
  /** What there is without a look of its own, or if that breaks. */
  readonly plain: ReactNode;
  /** The part of the look that is wanted, if it has that. */
  readonly children: (look: HandoverLook) => ReactNode | undefined;
}

/** Something of a way, as its plugin draws it. */
export function LookedAmong({
  contributed,
  way,
  plain,
  children,
}: LookedProps & { readonly contributed: ReadonlyArray<Contributed> }) {
  const found = way === undefined ? undefined : lookOf(contributed, way);
  const drawn = found === undefined ? undefined : children(found.look);
  return found === undefined || drawn === undefined ? (
    plain
  ) : (
    <PluginBoundary key={way} plugin={found.plugin} instead={plain}>
      {drawn}
    </PluginBoundary>
  );
}
