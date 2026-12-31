import * as Schema from "effect/Schema";

/** Where a repository has its releases: at GitHub, or at a GitLab of anybody. */
export type ReleasePlace =
  | { readonly _tag: "GitHub"; readonly repository: string }
  | { readonly _tag: "GitLab"; readonly origin: string; readonly repository: string };

const NAME = /^[\w.-]+\/[\w.-]+$/;
/** With all groups that it is in. */
const PATH = /^[\w.-]+(?:\/[\w.-]+)+$/;

/** What somebody wrote: `mira/rower` for GitHub, or the page of a repository. Nothing if it is neither. */
export const readReleasePlace = (text: string): ReleasePlace | undefined => {
  const said = text.trim();
  if (NAME.test(said)) {
    return { _tag: "GitHub", repository: said };
  }
  const url = URL.parse(said);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    return undefined;
  }
  // The page of a release says the repository too.
  const repository = url.pathname
    .replace(/^\/|\/+$/g, "")
    .replace(/\/(?:-|releases)(?:\/.*)?$/, "")
    .replace(/\.git$/, "");
  if (url.host === "github.com") {
    return NAME.test(repository) ? { _tag: "GitHub", repository } : undefined;
  }
  return PATH.test(repository) ? { _tag: "GitLab", origin: url.origin, repository } : undefined;
};

/** The same for each way to write it, and what people read. */
export const writeReleasePlace = (place: ReleasePlace): string =>
  place._tag === "GitHub" ? place.repository : `${place.origin}/${place.repository}`;

/** As `writeReleasePlace` has it. */
export const ReleaseAddress = Schema.String.check(
  Schema.makeFilter((text) => {
    const place = readReleasePlace(text);
    return place !== undefined && writeReleasePlace(place) === text;
  }),
);
