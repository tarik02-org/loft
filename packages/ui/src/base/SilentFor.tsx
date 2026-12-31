import type { CallSilence } from "@loft/domain/Thread";
import { ElapsedTime } from "#/base/parts.tsx";
import * as Elapsed from "@loft/utils/Elapsed";

const inMinutes = (milliseconds: number) => Elapsed.since(0, milliseconds);

/** Of a call that has printed nothing for long, so that somebody may look, stop it, or type what it waits for. */
export const SilentFor = ({ silence: { since, isInteractive } }: { readonly silence: CallSilence }) =>
  isInteractive ? (
    <span className="shrink-0 text-warning-foreground">Waiting for your input</span>
  ) : (
    <span className="shrink-0 whitespace-nowrap">
      silent for <ElapsedTime since={since} format={inMinutes} />
    </span>
  );
