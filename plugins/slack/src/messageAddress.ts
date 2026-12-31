import * as UrlPath from "@loft/utils/UrlPath";

/** What messages of Loft speak of: `loft:slack/message/<host>/<channel>[/<time>[/<time of the thread>]]`. */
export const MESSAGE = "message";

/** A message of Slack, a thread or a whole channel, as its address says it. */
export interface MessageAddress {
  /** Of the workspace: `harbour.slack.com`. */
  readonly host: string;
  readonly channel: string;
  /** Slack knows a message by its time: `1789143307.754349`. Without one it is the channel. */
  readonly ts: string | undefined;
  /** Of the first message of the thread that it is an answer in. */
  readonly threadTs: string | undefined;
}

const HOST = /^[a-z0-9-]+(?:\.enterprise)?\.slack\.com$/;
const CHANNEL = /^[CDG][A-Z0-9]{2,20}$/;
const TIME = /^\d{10}\.\d{6}$/;
const PATH = /^\/archives\/(?<channel>[^/]+)(?:\/p(?<seconds>\d{10})(?<rest>\d{6}))?\/?$/;

const addressIn = (host: string, channel: string, ts?: string, threadTs?: string): MessageAddress | undefined =>
  HOST.test(host) && CHANNEL.test(channel) && [ts, threadTs].every((time) => time === undefined || TIME.test(time))
    ? { host, channel, ts, threadTs }
    : undefined;

/** Nothing for an address of anything else, also not in Slack. */
export function messageAt(address: string): MessageAddress | undefined {
  const url = URL.parse(address);
  if (url === null || url.protocol !== "https:") {
    return undefined;
  }
  const { channel, seconds, rest } = PATH.exec(url.pathname)?.groups ?? {};
  const ts = seconds === undefined || rest === undefined ? undefined : `${seconds}.${rest}`;
  return channel === undefined
    ? undefined
    : addressIn(url.host, channel, ts, ts === undefined ? undefined : (url.searchParams.get("thread_ts") ?? undefined));
}

export const idOfMessage = ({ host, channel, ts, threadTs }: MessageAddress): string =>
  [host, channel, ts, threadTs].filter((part) => part !== undefined).join("/");

/** The other way round. Anybody may write a link, so it may be of nothing. */
export function messageOfId(id: string): MessageAddress | undefined {
  const [host = "", channel = "", ts, threadTs, ...more] = id.split("/");
  return more.length > 0 ? undefined : addressIn(host, channel, ts, threadTs);
}

/** As Slack's own "Copy link" has it. */
export const addressOfMessage = ({ host, channel, ts, threadTs }: MessageAddress): string => {
  const place = UrlPath.make`https://${host}/archives/${channel}`;
  if (ts === undefined) {
    return place;
  }
  const thread = threadTs === undefined || threadTs === ts ? "" : UrlPath.make`?thread_ts=${threadTs}&cid=${channel}`;
  return `${place}/p${ts.replace(".", "")}${thread}`;
};
