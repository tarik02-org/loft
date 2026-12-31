import { HOUR, isFull, isScarce, memoryPart, memoryText, percentText, roomText } from "@loft/domain/Vitals";
import type { SeenVitals, VitalsPoint } from "@loft/domain/Vitals";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";

/** What is known of how environments do, and what makes them, by their IDs. The page around it follows that. */
export const VitalsContext = createContext<ReadonlyMap<string, SeenVitals>>(new Map());

/** What is older is no news any more: its age is said in place of what changes all the time. */
const OLD = 30_000;

const SCARCE = "text-warning-foreground";

interface VitalsProps {
  /** Without one there is only the room for it, so that others stand below each other. */
  readonly of?: string | undefined;
}

/** How a system does, in a line. It has the same room whatever it says, and before it says anything. */
export function VitalsLine({ of }: VitalsProps) {
  const seen = useContext(VitalsContext).get(of ?? "");
  const now = useNow();
  const { at, vitals } = seen ?? {};
  const [disk] = vitals?.disks ?? [];
  return (
    <span
      className={cn(
        "grid min-h-[1lh] shrink-0 grid-cols-[7ch_14ch_12ch] text-xs whitespace-nowrap text-muted-foreground tabular-nums max-sm:grid-cols-[8ch_15ch_auto] sm:text-end",
        of === undefined && "max-sm:hidden",
      )}
    >
      {vitals !== undefined && at !== undefined && (
        <>
          <span aria-label="Processor">
            {now - at > OLD ? Elapsed.ago(at, now) : percentText(vitals.processor.used)}
          </span>
          <span aria-label="Memory" className={cn(isFull(vitals.memory) && SCARCE)}>
            {memoryText(vitals.memory)}
          </span>
          <span aria-label="Disk" className={cn(vitals.disks.some(isScarce) && SCARCE)}>
            {disk !== undefined && `${roomText(disk.free)} free`}
          </span>
        </>
      )}
    </span>
  );
}

const WIDTH = 60;
const HEIGHT = 16;

/** The last hour, with now at the right. */
function HourLine({
  hour,
  until,
  part,
}: {
  hour: ReadonlyArray<VitalsPoint>;
  until: number;
  part: "processor" | "memory";
}) {
  const points = hour.map((point) => {
    const x = WIDTH * (1 - (until - point.at) / HOUR);
    return `${x.toFixed(1)},${(HEIGHT * (1 - point[part])).toFixed(1)}`;
  });
  return (
    <svg
      aria-hidden
      viewBox={`0 -1 ${WIDTH} ${HEIGHT + 2}`}
      preserveAspectRatio="none"
      className="h-5 w-28 shrink-0 border-b border-border/60 text-icon-muted"
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

interface FactProps {
  readonly name: string;
  readonly line?: ReactNode;
  readonly isScarce?: boolean;
  readonly children: ReactNode;
}
const Fact = ({ name, line, isScarce: scarce = false, children }: FactProps) => (
  <div className="flex min-h-10 flex-wrap items-center gap-x-4 px-3 py-1.5">
    <span className="min-w-0 flex-1 wrap-anywhere">{name}</span>
    {line}
    <span className={cn("min-w-40 text-end text-xs text-muted-foreground tabular-nums", scarce && SCARCE)}>
      {children}
    </span>
  </div>
);

const NOT_KNOWN = "–";

/** All of it, with a line for the last hour. */
export function VitalsDetails({ of }: { readonly of: string }) {
  const seen = useContext(VitalsContext).get(of);
  const now = useNow();
  const { at = 0, hour = [], vitals } = seen ?? {};
  const isOld = seen !== undefined && now - at > OLD;
  const [first, ...others] = vitals?.disks ?? [];
  const lineOf = (part: "processor" | "memory") => <HourLine hour={hour} until={at} part={part} />;
  return (
    <section aria-label="How it does" className="grid gap-2 text-sm">
      <h3 className="font-medium">{isOld ? `How it did, ${Elapsed.ago(at, now)}` : "How it does"}</h3>
      <div className="rounded-xl border border-border/60 bg-card shadow-xs/5 *:not-first:border-t *:not-first:border-border/50">
        <Fact name="Processor" line={lineOf("processor")}>
          {vitals === undefined
            ? NOT_KNOWN
            : `${percentText(vitals.processor.used)} of ${vitals.processor.threads} threads`}
        </Fact>
        <Fact name="Memory" line={lineOf("memory")} isScarce={vitals !== undefined && isFull(vitals.memory)}>
          {vitals === undefined ? NOT_KNOWN : `${memoryText(vitals.memory)}, ${percentText(memoryPart(vitals.memory))}`}
        </Fact>
        {[first, ...others].map((disk) => (
          <Fact
            key={disk?.folder ?? "~"}
            name={disk === undefined || disk.folder === "~" ? "Disk" : `Disk of ${disk.folder}`}
            isScarce={disk !== undefined && isScarce(disk)}
          >
            {disk === undefined ? NOT_KNOWN : `${roomText(disk.free)} free of ${roomText(disk.size)}`}
          </Fact>
        ))}
        <Fact name="Load in 1, 5 and 15 minutes">
          {vitals === undefined || vitals.load === null
            ? NOT_KNOWN
            : [vitals.load.one, vitals.load.five, vitals.load.fifteen].map((load) => load.toFixed(1)).join(" · ")}
        </Fact>
        <Fact name="Started">
          {vitals === undefined || vitals.startedAt === null ? NOT_KNOWN : Elapsed.ago(vitals.startedAt, now)}
        </Fact>
        <Fact name="System">{vitals?.system ?? NOT_KNOWN}</Fact>
      </div>
    </section>
  );
}
