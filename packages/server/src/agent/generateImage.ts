import { throughOutages } from "@loft/database/statements";
import { imageModelsFor } from "@loft/domain/imageModels";
import { extensionOf } from "@loft/domain/mimeType";
import type { ModelId } from "@loft/domain/Model";
import { WORKSPACE } from "@loft/domain/WorkspaceFile";
import * as Tool from "@loft/engine/Tool";
import { ImageQuality, ImageShape } from "@loft/plugin/server/Generators";
import type { MadeImage, Picture } from "@loft/plugin/server/Generators";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { SideModels } from "../asking/SideModels.ts";
import { fitted } from "../environments/fileTools.ts";
import type { Images } from "../environments/fileTools.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { Attachments } from "../files/Attachments.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { ImageModels } from "../images/ImageModels.ts";
import { lookAtPicture } from "../images/lookAtPicture.ts";
import { Projects } from "../projects/Projects.ts";
import { imageModelNamed } from "../starting/whoIsMeant.ts";
import { Threads } from "../threads/Threads.ts";
import type { Place } from "./Places.ts";
import { makeBeginOnce } from "./sending.ts";
import { roleOf } from "./role.ts";

/** In bytes. No service takes a larger one. */
const LARGEST_REFERENCE = 50 * 1024 * 1024;
const LONGEST_NAME = 60;

const Made = Schema.Struct({
  path: Schema.NullOr(Schema.String).annotate({
    description: `In \`${WORKSPACE}\`, or \`null\` if it could not be saved`,
  }),
  model: Schema.String.annotate({ description: "That made it, as its provider says" }),
  width: Schema.Int,
  height: Schema.Int,
});

const shapeOf = ({ width, height }: { readonly width: number; readonly height: number }): ImageShape =>
  width === height ? "square" : width > height ? "landscape" : "portrait";

/** Where it came out in another way than was wished. */
const unmet = (
  wished: { readonly shape?: ImageShape; readonly quality?: ImageQuality },
  came: { readonly shape: ImageShape; readonly quality: string | undefined },
): string => {
  const others = [
    ...(wished.shape === undefined || wished.shape === came.shape ? [] : [`${came.shape} and not ${wished.shape}`]),
    ...(wished.quality === undefined || came.quality === undefined || wished.quality === came.quality
      ? []
      : [`of ${came.quality} quality and not ${wished.quality}`]),
  ];
  return others.length === 0 ? "" : ` It came out ${others.join(", and ")}: the provider did not go by the wish.`;
};

/** Has a model make an image, whichever one the agent itself uses. */
export const makeGenerateImage = Effect.fn("makeGenerateImage")(function* ({
  thread,
  images,
  place,
}: {
  readonly thread: ThreadMeta;
  readonly images: Images;
  readonly place: (at: string) => Effect.Effect<Place, Tool.ToolFailure>;
}) {
  const { id: threadId, projectId } = thread;
  const beginOnce = yield* makeBeginOnce(threadId);
  const attachments = yield* Attachments;
  const models = yield* ImageModels;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const { count } = yield* SideModels;

  /** Asked again at every call: settings and providers change while a session is open. */
  const takenFor = Effect.fnUntraced(function* (uses?: ModelId) {
    const [{ settings }, all] = yield* Effect.all([Effect.orDie(projects.equipped(projectId)), models.models], {
      concurrency: 2,
    });
    return imageModelsFor(settings, all, uses);
  });

  const readReference = Effect.fnUntraced(function* ({ at, path }: { readonly at: string; readonly path: string }) {
    const file = yield* (yield* place(at)).openFile(path, LARGEST_REFERENCE);
    const bytes = yield* Stream.mkUint8Array(ByteSource.content(file));
    const picture = lookAtPicture(bytes);
    if (picture === undefined) {
      return yield* Tool.failed(`${path} is no PNG, JPEG or WebP, so nothing was made. Convert it first.`);
    }
    return { name: PosixPath.name(path), mimeType: picture.mimeType, bytes } satisfies Picture;
  }, Effect.scoped);

  /** It is paid for, so an agent gets it also where it cannot be kept. */
  const keep = Effect.fnUntraced(function* (
    file: { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array },
    callId: Tool.ToolCall["callId"],
  ) {
    const { bytes, ...named } = file;
    const { id } = yield* throughOutages(
      attachments.add({ ...named, content: Stream.make(bytes) }, projectId, { threadId, callId }),
    );
    return pathsOf(yield* attachments.list(projectId)).get(id) ?? named.name;
  });

  const tool = Tool.own({
    name: "generate_image",
    description:
      "Have a model that makes images draw one, or change one that you give as a reference. It costs the person, and takes up to a few minutes. The person sees the image in Loft as soon as it is there, so do not show it there again.",
    input: Schema.Struct({
      title: Schema.NonEmptyString.annotate({
        description: "What it shows, in a few words, for the person and for the name of its file",
      }),
      prompt: Schema.NonEmptyString.annotate({
        description: "All that the model is told, as it knows nothing of this conversation",
      }),
      references: Schema.optionalKey(
        Schema.Array(Schema.Struct({ at: Schema.String, path: Schema.NonEmptyString })).annotate({
          description: `Images to change or to go by. What the person sent is in \`${WORKSPACE}\``,
        }),
      ),
      shape: Schema.optionalKey(ImageShape),
      quality: Schema.optionalKey(ImageQuality.annotate({ description: "What is usual for the model without it" })),
      model: Schema.optionalKey(
        Schema.String.annotate({
          description: `Only if the person or the task asks for another than the usual one, as it costs money, and its company gets the prompt and the references: its ID, or what the person calls it.${roleOf(thread).isSubagent ? "" : " `start_options` says what there is"}`,
        }),
      ),
    }),
    output: Made,
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* ({ title, prompt, references = [], shape, quality, model: named }, { callId }) {
      const there = yield* takenFor((yield* Effect.orDie(threads.meta(threadId))).model);
      if (there === undefined) {
        return yield* Tool.failed(
          "Nothing makes images here now. The person chooses what does in Settings, under General.",
        );
      }
      const model = named === undefined ? there.usual : yield* imageModelNamed(named, there.models);
      if (references.length > 0 && model.takes?.includes("image") === false) {
        return yield* Tool.failed(`${model.name} makes images from words alone. Go on without references.`);
      }
      const wished = { ...(shape === undefined ? {} : { shape }), ...(quality === undefined ? {} : { quality }) };
      const pictures = yield* Effect.forEach(references, readReference);
      yield* beginOnce(callId);
      const made: MadeImage = yield* models
        .make(model.id, { prompt, references: pictures, ...wished })
        .pipe(Effect.catchTag("NotMade", ({ detail }) => Tool.failed(`No image was made. ${detail}`)));
      const picture = lookAtPicture(made.bytes);
      if (picture === undefined) {
        return yield* Tool.failed(
          `What ${model.name} made is in a format that Loft does not know. The provider may count it all the same.`,
        );
      }
      const { mimeType, width, height } = picture;
      const { bytes, model: maker = model.id } = made;
      const name = `${Excerpt.clip(Excerpt.line(title), LONGEST_NAME)}${extensionOf(mimeType)}`;
      const kept = yield* keep({ name, mimeType, bytes }, callId).pipe(
        Effect.map((path) => ({ path, said: `${path} in \`${WORKSPACE}\`` })),
        Effect.catchTag(["BlobProblem", "FileTooLarge"], ({ message }) =>
          Effect.succeed({ path: null, said: `An image that could not be saved (${message})` }),
        ),
      );
      if (made.used !== undefined) {
        const { input, output } = made.used;
        yield* count({ threadId }, { [model.id]: { input, output, cacheRead: 0, cacheWrite: 0, cost: null } });
      }
      const by = maker === model.id ? maker : `${maker}, asked for as ${model.id}`;
      return {
        value: { path: kept.path, model: maker, width, height },
        text: `${kept.said}: ${width}×${height}, made by ${by}.${unmet(wished, { shape: shapeOf(picture), quality: made.quality })}`,
        images: yield* fitted(images, { mimeType, bytes }),
      };
    }),
  });
  return { tool, isUseful: Effect.map(takenFor(), (there) => there !== undefined) };
});
