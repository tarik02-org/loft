import type { RepositoryAt } from "@loft/plugin-coding/contract/Adapters";
import { fileInRepository, pathOn } from "@loft/plugin-coding/contract/adapting";
import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const decoded = (text: string) => Option.getOrElse(PercentCode.decode(text), () => text);

/** Where GitLab gives the token of an account what a text has as a picture. */
export function placesOfPicture(
  { address }: Pick<RepositoryAt, "address">,
  picture: string,
): ReadonlyArray<HttpClientRequest.HttpClientRequest> {
  const path = decoded(pathOn(address, picture) ?? "");
  const projects = UrlPath.raw(`${address}/api/v4/projects`);
  const [, byId, byName, secret, file] =
    /^\/(?:-\/project\/(\d+)|(.+?)(?:\/-)?)\/uploads\/([0-9a-f]{32})\/([^/]+)$/.exec(path) ?? [];
  if (secret !== undefined && file !== undefined) {
    return [
      HttpClientRequest.get(UrlPath.make`${projects}/${byId ?? byName ?? ""}/uploads/${secret}/${file}`),
      // Before 17.4 there is no such request, and only pictures that all can see are here.
      HttpClientRequest.get(picture),
    ];
  }
  const [, project = "", rest = ""] = /^\/(.+?)\/(?:-\/)?raw\/(.+)$/.exec(path) ?? [];
  return !UrlPath.canHold(rest)
    ? []
    : fileInRepository(rest).map(({ ref, path: name }) =>
        HttpClientRequest.get(UrlPath.make`${projects}/${project}/repository/files/${name}/raw?ref=${ref}`),
      );
}
