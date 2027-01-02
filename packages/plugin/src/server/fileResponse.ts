import * as Attachment from "@loft/domain/Attachment";
import { isSound, videoTypeOf } from "@loft/domain/mimeType";
import * as PercentCode from "@loft/utils/PercentCode";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Stream from "effect/Stream";

interface Piece {
  readonly from: number;
  /** The first byte that is not in it. */
  readonly to: number;
}

/**
 * The piece that a `Range` asks for; nothing if it says nothing that is understood, which is no mistake, and "None" if
 * the file has no such piece. Several at once are never asked for by who shows or resumes something.
 */
const pieceOf = (range: string | undefined, size: number): Piece | "None" | undefined => {
  const [, first = "", last = ""] = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? "") ?? [];
  if (first === "" && last === "") {
    return undefined;
  }
  if (first === "") {
    return Number(last) === 0 || size === 0 ? "None" : { from: Math.max(0, size - Number(last)), to: size };
  }
  if (last !== "" && Number(last) < Number(first)) {
    return undefined;
  }
  return Number(first) >= size
    ? "None"
    : { from: Number(first), to: last === "" ? size : Math.min(size, Number(last) + 1) };
};

/**
 * So little is read before anything is answered, and what fails is told by the status. Whoever wants to know that of a
 * larger file asks for its first byte.
 */
const READ_FIRST = 1024 * 1024;

const DRAWING = "image/svg+xml";

/**
 * Agents make files too. None may act as a page of this address, from where it could open shells.
 * Images, videos and sounds are shown, everything else is downloaded.
 */
export const fileResponse = Effect.fnUntraced(function* <E extends { readonly message: string }>(
  { name, mimeType }: { readonly name: string; readonly mimeType: string },
  file: ByteSource.ByteSource<E>,
  {
    cached,
    version,
  }: {
    readonly cached: string;
    /** Another one for other content. Without it nobody can go on with a download that broke off. */
    readonly version?: string;
  },
) {
  const { headers: asked, method } = yield* HttpServerRequest.HttpServerRequest;
  const etag = version === undefined ? undefined : `"${version}"`;
  const isSame = asked["if-range"] === undefined || asked["if-range"] === etag;
  const piece = method === "GET" && isSame ? pieceOf(asked["range"], file.size) : undefined;
  if (piece === "None") {
    return HttpServerResponse.empty({ status: 416, headers: { "content-range": `bytes */${file.size}` } });
  }
  const { from, to } = piece ?? { from: 0, to: file.size };
  const video = videoTypeOf({ name, mimeType });
  const isShown = video !== undefined || Attachment.isImage({ mimeType }) || isSound({ mimeType });
  const content = file.read(from, to - from);
  const options = {
    status: piece === undefined ? 200 : 206,
    // One in SVG is shown where a page has it as a picture, which runs nothing of it. By itself it is only downloaded.
    contentType: isShown || mimeType === DRAWING ? (video ?? mimeType) : "application/octet-stream",
    headers: {
      "accept-ranges": "bytes",
      ...(piece === undefined ? {} : { "content-range": `bytes ${from}-${to - 1}/${file.size}` }),
      ...(etag === undefined ? {} : { etag }),
      "content-disposition": `${isShown ? "inline" : "attachment"}; filename*=UTF-8''${PercentCode.encodeStrict(name)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": cached,
    },
  };
  return to - from <= READ_FIRST
    ? HttpServerResponse.uint8Array(yield* Stream.mkUint8Array(content), options)
    : HttpServerResponse.stream(
        Stream.tapError(content, (error) => Effect.logWarning("A file broke off", { error })),
        { ...options, contentLength: to - from },
      );
});
