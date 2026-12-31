import type { Diagnostics, Notice, SignalState } from "@loft/domain/Diagnostics";
import * as Iso from "@loft/utils/Iso";

import { useFollowed } from "@loft/client/queries/followed";
import { loft } from "@loft/client/connection/rpc";

const watch = () => loft["diagnostics.watch"]();

/** How the server is, for as long as somebody looks. */
export function useDiagnostics(): Diagnostics | undefined {
  return useFollowed({ stream: watch, take: (_before, now) => now });
}

/** What a notice says beside its message. */
export const detailOf = ({ fields, fault }: Notice): string =>
  [...Object.entries(fields).map(([name, value]) => `${name}=${value}`), ...(fault === null ? [] : [fault])].join("\n");

const standing = ({ to, sentAt, problem }: SignalState): string => {
  if (to === null) {
    return "off";
  }
  const sent = sentAt === null ? "nothing sent yet" : `last sent ${Iso.of(sentAt)}`;
  return `${to}, ${problem ?? "well"}, ${sent}`;
};

/** All of it for somebody who helps, in a mail or an issue. */
export const asText = ({ version, startedAt, signals, misconfigured, notices }: Diagnostics): string =>
  [
    `Loft ${version}, running since ${Iso.of(startedAt)}`,
    ...(misconfigured === null ? [] : [`Export is off: ${misconfigured}`]),
    ...signals.map((signal) => `${signal.signal}: ${standing(signal)}`),
    "",
    ...notices.flatMap((notice) => [
      [
        Iso.of(notice.at),
        notice.level.toUpperCase(),
        `[${notice.from}]`,
        notice.message,
        ...(notice.times === 1 ? [] : [`(${notice.times} times)`]),
      ].join(" "),
      ...detailOf(notice)
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => `    ${line}`),
    ]),
  ].join("\n");
