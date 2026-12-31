import * as Elapsed from "@loft/utils/Elapsed";

import type { Portal } from "../Portal.ts";

const MINUTE = 60_000;

/** `23h left`, or that it stays. */
export const leftOf = ({ until }: Pick<Portal, "until">, now: number): string =>
  until === null ? "Until closed" : until - now < MINUTE ? "Ending soon" : `${Elapsed.since(now, until)} left`;
