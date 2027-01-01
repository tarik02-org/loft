import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

import * as GitHub from "./GitHub.ts";
import * as Image from "./Image.ts";
import * as ImageVersions from "./ImageVersions.ts";
import * as Release from "./Release.ts";
import * as Repository from "./Repository.ts";
import * as VersionDeletion from "./VersionDeletion.ts";

const MARK = "<!-- preview -->";
const tagOf = (pull: number) => `pr-${pull}`;
const titleOf = (pull: number) => `Preview of #${pull}`;

interface Tried {
  readonly pull: number;
  readonly version: string;
  /** What it was built from. */
  readonly commit: string;
}

/** What the comment says. `releases` is the page of them, and `image` the name of the image without a tag. */
const wordsOf = ({ pull, commit }: Tried, releases: string, image: string) => {
  const tag = tagOf(pull);
  return `### Preview of \`${commit.slice(0, 7)}\`

As a [single file or the desktop app](${releases}/tag/${tag}), such as this one for Linux and Macs:

\`\`\`sh
curl -fsSL ${releases}/download/${tag}/loft-$(uname -sm | tr ' ' -).tar.gz | tar xz loft
LOFT_DEMO=true LOFT_DATA_DIR=$(mktemp -d) ./loft
\`\`\`

As an image:

\`\`\`sh
docker run --rm -p 127.0.0.1:4400:4400 -e LOFT_DEMO=true ${image}:${tag}
\`\`\`

It is not signed. It goes once this is closed or loses the label \`preview\`.`;
};

/**
 * Lets people try a pull request: as an image, as a prerelease with the files of `folder`, and by a comment that says
 * how. The tag is at `base`, a commit of the default branch, as GitHub lets no workflow tag one with other workflows.
 */
export const publish = Effect.fn("Preview.publish")(function* (
  tried: Tried,
  base: string,
  folder: string,
  images: string,
) {
  const github = yield* GitHub.GitHub;
  const { pull, version, commit } = tried;
  const tag = tagOf(pull);
  // The one with the commit is how those of before are found once all of it goes.
  yield* Image.join(images, [tag, `${tag}-${commit}`]);

  const title = titleOf(pull);
  yield* github.deletePrereleaseDrafts(tag, title);
  yield* github.renewPrerelease({
    tag,
    files: yield* Release.summedFilesIn(folder),
    owns: () => true,
    notes: () => `${version}, built from ${commit}. It is not signed.`,
    moved: { commit: base, title },
  });
  const repository = yield* Repository.config;
  const page = `${yield* Config.String("GITHUB_SERVER_URL")}/${repository.owner}/${repository.name}/releases`;
  yield* github.renewComment(pull, MARK, wordsOf(tried, page, `ghcr.io/${Repository.imageName(repository)}`));
});

/** Takes all of it away again. */
export const remove = Effect.fn("Preview.remove")(function* (pull: number) {
  const github = yield* GitHub.GitHub;
  yield* github.deleteComment(pull, MARK);

  const tag = tagOf(pull);
  yield* github.deletePrereleaseDrafts(tag, titleOf(pull));
  yield* github.deleteRelease(tag);
  yield* VersionDeletion.run((versions) => Effect.succeed(ImageVersions.previews(versions, pull)), { dryRun: false });
});
