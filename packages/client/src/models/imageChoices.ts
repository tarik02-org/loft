import { imageModelsIn, usualImageModel } from "@loft/domain/imageModels";
import type { ImageModel } from "@loft/domain/imageModels";
import { NO_IMAGES } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";

/** Two providers may have the same one. */
const calledIn = ({ name, provider }: ImageModel): string => `${name} from ${provider}`;

interface Choosing {
  /** What holds in the place. */
  readonly settings: Settings.Resolved;
  readonly chosen: Settings.ImageMaker | undefined;
  /** Whether a place above has chosen: there is no default then. */
  readonly isSaidAbove: boolean;
}

/** What can be chosen to make images in a place, by what is kept, with what each is called; `""` is to choose nothing. */
export const imageChoices = (
  models: ReadonlyArray<ImageModel>,
  { settings, chosen, isSaidAbove }: Choosing,
): ReadonlyArray<readonly [value: string, name: string]> => {
  const allowed = imageModelsIn(settings, models);
  const usual = usualImageModel(allowed, undefined);
  const isMissing = chosen !== undefined && chosen !== NO_IMAGES && !allowed.some(({ id }) => id === chosen);
  return [
    ...(isSaidAbove
      ? []
      : [["", usual === undefined ? "Default: no model can" : `Default: ${calledIn(usual)}`] as const]),
    ...allowed.map((model) => [model.id, calledIn(model)] as const),
    ...(isMissing ? [[chosen, `${chosen}, not available here`] as const] : []),
    [NO_IMAGES, "Nothing"],
  ];
};
