import * as UrlPath from "@loft/utils/UrlPath";
import * as Config from "effect/Config";
import * as Schema from "effect/Schema";

/** A GitHub repository, whose container image is the package of the same name under the same owner. */
interface Repository {
  readonly owner: string;
  readonly name: string;
}

const OwnerAndName = Schema.String.check(Schema.isPattern(/^[^/]+\/[^/]+$/));

/** `GITHUB_REPOSITORY` (`owner/name`), which Actions sets in every job. */
export const config: Config.Config<Repository> = Config.schema(OwnerAndName, "GITHUB_REPOSITORY").pipe(
  Config.map((value) => {
    const [owner = "", name = ""] = value.split("/");
    return { owner, name };
  }),
);

/** Its page at GitHub. */
export const page = Config.all({ server: Config.String("GITHUB_SERVER_URL"), repository: config }).pipe(
  Config.map(({ server, repository }) => UrlPath.make`${UrlPath.raw(server)}/${repository.owner}/${repository.name}`),
);

/** The token the workflows have: `GH_TOKEN`, as `gh` reads it. */
export const token = Config.Redacted("GH_TOKEN");

/** The image's name on a registry, which only takes lowercase repository names. */
export const imageName = (repository: Repository): string => `${repository.owner}/${repository.name}`.toLowerCase();
