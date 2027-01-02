// How large a picture is drawn, and where: in pixels of the page, from the middle of the room that there is for it.

export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface View extends Point {
  /** 1 is a pixel of the picture on a pixel of the page. */
  readonly scale: number;
}

/** The largest, unless all of the picture is larger still. */
const MOST = 8;
/** What a key or a button makes of it. */
export const STEP = 1.5;

/** All of it in sight. One that is smaller than its room stays as it is, and sharp. */
export const fitting = (picture: Size, room: Size): View => ({
  scale: Math.min(1, room.width / picture.width, room.height / picture.height),
  x: 0,
  y: 0,
});

/** How far its middle may go: its edge stops at that of the room, and what has room enough stays in the middle. */
const within = (at: number, size: number, room: number): number => {
  const most = Math.max(0, (size - room) / 2);
  return Math.min(most, Math.max(-most, at)) + 0;
};

export const placed = ({ scale, x, y }: View, picture: Size, room: Size): View => ({
  scale,
  x: within(x, picture.width * scale, room.width),
  y: within(y, picture.height * scale, room.height),
});

/** Makes it larger or smaller. What of it was at `from` is at `to` then, which are one place but for two fingers. */
export function zoomed(
  view: View,
  scale: number,
  { picture, room, from, to = from }: { picture: Size; room: Size; from: Point; to?: Point },
): View {
  const least = fitting(picture, room).scale;
  const next = Math.min(Math.max(MOST, least), Math.max(least, scale));
  const times = next / view.scale;
  return placed(
    { scale: next, x: to.x - (from.x - view.x) * times, y: to.y - (from.y - view.y) * times },
    picture,
    room,
  );
}
