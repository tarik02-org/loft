import * as PercentCode from "@loft/utils/PercentCode";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { pathOn } from "../pages.ts";

/**
 * By which it is known that a picture or a video in a text is one that its host shows only to who is signed in there. Each
 * is a regular expression. It is data, so that the app and the server read addresses in the same way.
 */
export const HostPictures = Schema.Struct({
  /** For the path of an address on the host, with what is asked behind it. */
  here: Schema.String,
  /** For whole addresses of the public host's other names. */
  elsewhere: Schema.optionalKey(Schema.String),
  /** For what is written without a host, and is meant within the repository that the text is about. */
  within: Schema.optionalKey(Schema.String),
  /** For the path of one that the host shows as a video where its bare address stands in a text. */
  video: Schema.optionalKey(Schema.String),
});
export type HostPictures = typeof HostPictures.Type;

interface TextOn {
  /** Of the host, without a slash at the end. */
  readonly address: string;
  readonly repository: string;
}
interface Known {
  /** The public host. */
  readonly address: string;
  readonly pictures?: HostPictures | undefined;
}

const isLike = (pattern: string | undefined, text: string) => pattern !== undefined && new RegExp(pattern).test(text);

/** The whole address of a picture in a text about a repository, if it is one that only its host can show. */
export function pictureOnHost({ address, repository }: TextOn, forge: Known, src: string): string | undefined {
  const { pictures } = forge;
  if (pictures === undefined || src === "") {
    return undefined;
  }
  const place = `${address}/${repository}`;
  // Pages of pull requests and issues are as deep as this, by which a path without a slash before it is meant.
  const url = isLike(pictures.within, src) ? URL.parse(`${place}${src}`) : URL.parse(src, `${place}/issues/1`);
  if (url === null) {
    return undefined;
  }
  // Without a name and a password that somebody has put into it.
  const href = `${url.origin}${url.pathname}${url.search}`;
  // The token of an account goes there: not without TLS, if the host has it.
  const path = url.origin === new URL(address).origin ? pathOn(address, href) : undefined;
  const isKnown =
    path === undefined
      ? address === forge.address && isLike(pictures.elsewhere, href)
      : isLike(pictures.here, `${path}${url.search}`);
  return isKnown ? href : undefined;
}

/** The same for a bare address that the host shows as a video. */
export function videoOnHost(at: TextOn, forge: Known, address: string): string | undefined {
  const url = pictureOnHost(at, forge, address);
  return url !== undefined && isLike(forge.pictures?.video, pathOn(at.address, url) ?? "") ? url : undefined;
}

const TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["avif", "image/avif"],
  ["svg", "image/svg+xml"],
  ["mp4", "video/mp4"],
  ["m4v", "video/mp4"],
  ["webm", "video/webm"],
  ["mov", "video/quicktime"],
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["m4a", "audio/mp4"],
  ["flac", "audio/flac"],
]);
const SHOWN = new Set(TYPES.values());
/** What hosts say of a file whose type they do not tell. */
const UNTOLD = /^(?:|application\/octet-stream|binary\/octet-stream|text\/plain|application\/vnd\.github\..*)$/;

/** Of which type it is, by what its host says, or else by its name. Nothing for all that is no picture, video or sound. */
export function shownTypeOf(name: string, said: string | undefined): string | undefined {
  const type = (said ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return SHOWN.has(type)
    ? type
    : UNTOLD.test(type)
      ? TYPES.get(name.split(".").at(-1)?.toLowerCase() ?? "")
      : undefined;
}

/** What it is called as a file: addresses of uploads often have no ending. */
export const fileNameOf = (name: string, type: string): string =>
  TYPES.get(name.split(".").at(-1)?.toLowerCase() ?? "") === type
    ? name
    : `${name}.${[...TYPES].find(([, one]) => one === type)?.[0] ?? "bin"}`;

export const nameInAddress = (address: string): string => {
  const name = PosixPath.name(new URL(address).pathname);
  return Option.getOrElse(PercentCode.decode(name), () => name);
};
/** As far as the address says it: many of an upload do not. */
export const isVideo = (address: string): boolean =>
  shownTypeOf(nameInAddress(address), undefined)?.startsWith("video/") === true;
