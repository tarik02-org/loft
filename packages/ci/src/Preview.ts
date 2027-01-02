import * as ReleaseFiles from "@loft/domain/ReleaseFiles";
import * as UrlPath from "@loft/utils/UrlPath";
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

As [the desktop app or a server](${releases}/tag/${tag}), such as this server for Linux and Macs:

\`\`\`sh
curl -fsSL ${releases}/download/${tag}/loft-server-$(uname -sm | sed 's/Darwin/macos/;s/Linux/linux/;s/ /-/').tar.gz | tar xz loft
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
  const page = yield* Repository.page;
  const how = UrlPath.make`${UrlPath.raw(page)}/pull/${pull}`;
  const downloads = ReleaseFiles.downloadsOf(page, tag, { isSigned: false });
  yield* github.deletePrereleaseDrafts(tag, title);
  yield* github.renewPrerelease({
    tag,
    files: yield* Release.summedFilesIn(folder),
    owns: () => true,
    notes: () => `${downloads}\n\n${version}, built from ${commit}. It is not signed. [How to try it](${how}).`,
    moved: { commit: base, title },
  });
  const repository = yield* Repository.config;
  const image = `ghcr.io/${Repository.imageName(repository)}`;
  yield* github.renewComment(pull, MARK, wordsOf(tried, `${page}/releases`, image));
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
