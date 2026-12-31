import { MANY } from "@loft/domain/Notification";
import type { Told } from "@loft/domain/Notification";
import type { ShellNotification } from "@loft/domain/Shell";

/** What a device shows of all that the person was told: one for each thread, and one for all that were told together. */
export const noticesOf = (told: ReadonlyArray<Told>): ReadonlyArray<ShellNotification> => {
  const together = told.filter(({ tag }) => tag === MANY);
  const [last] = together;
  return [
    ...told.filter(({ tag }) => tag !== MANY),
    ...(last === undefined
      ? []
      : together.length === 1
        ? [last]
        : [{ ...last, title: "Loft", body: `${together.length} threads need you`, path: "/" }]),
  ];
};
