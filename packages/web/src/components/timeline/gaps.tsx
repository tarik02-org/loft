import { USUAL, usualHeight } from "@loft/client/timeline/gapRooms";
import type { Rooms } from "@loft/client/timeline/gapRooms";
import type { RowOf } from "@loft/client/timeline/row";
import { Spinner } from "@loft/ui/spinner";
import { useStore } from "zustand";

interface GapRoomProps {
  readonly row: RowOf<"gap">;
  readonly pitch: number | undefined;
  readonly rooms: Rooms;
}

export function GapRoom({ row: { id, gap }, pitch = USUAL, rooms }: GapRoomProps) {
  const height = useStore(rooms, (heights) => heights.get(id));
  return (
    <div data-gap={id} style={{ height: height ?? usualHeight(gap, pitch) }}>
      <div className="sticky inset-y-[40%] flex h-10 items-center justify-center">
        <Spinner size="sm" tone="muted" aria-label="Reading more" />
      </div>
    </div>
  );
}
