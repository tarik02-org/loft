import type { RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { fileInRepository, pathOn } from "@loft/plugin-coding/contract/adapting";
import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const RAW = "https://raw.githubusercontent.com";
/** The end of `/12345/67890-<id>.png`, of which the ID is that of the attachment. Its address is good for some minutes only. */
const PRIVATE = /-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.\w+$/;

const decoded = (text: string) => Option.getOrElse(PercentCode.decode(text), () => text);

/** Where GitHub gives the token of an account what a text has as a picture. `api` is where its API is. */
export function placesOfPicture(
  { address }: Pick<RepositoryAt, "address">,
  api: string,
  picture: string,
): ReadonlyArray<HttpClientRequest.HttpClientRequest> {
  const url = new URL(picture);
  const path = pathOn(address, picture);
  if (path?.startsWith("/user-attachments/") === true) {
    return [HttpClientRequest.get(picture)];
  }
  const [, id] = PRIVATE.exec(url.pathname) ?? [];
  if (path === undefined && url.origin !== RAW) {
    return id === undefined
      ? []
      : [HttpClientRequest.get(UrlPath.make`${UrlPath.raw(address)}/user-attachments/assets/${id}`)];
  }
  const inRepository = path === undefined ? /^\/([^/]+\/[^/]+)\/(.+)$/ : /^\/([^/]+\/[^/]+)\/(?:raw|blob)\/(.+)$/;
  const [, repository = "", rest = ""] = inRepository.exec(decoded(path ?? url.pathname)) ?? [];
  return !UrlPath.canHold(`${repository}/${rest}`)
    ? []
    : fileInRepository(rest).map(({ ref, path: file }) =>
        HttpClientRequest.get(
          UrlPath.make`${UrlPath.raw(api)}/repos/${UrlPath.segments(repository)}/contents/${UrlPath.segments(file)}?ref=${ref}`,
        ).pipe(HttpClientRequest.setHeader("accept", "application/vnd.github.raw+json")),
      );
}
