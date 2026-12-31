import type { Modality } from "@loft/domain/Model";

const IMAGES = /image|dall-e|nano-banana/i;
/** Services list these too, and nothing in Loft asks them. */
const OTHERS = /embed|whisper|tts|(?<![a-z])review|moderation|transcribe|rerank|speech|sora|veo/i;

/** What a model makes that no catalog knows, as far as its name says it. */
export const makesByName = (id: string): ReadonlyArray<Modality> | null => (IMAGES.test(id) ? ["image"] : null);

/** Whether a model that a service lists is one for agents, or one that makes images. */
export const isOfUse = (id: string): boolean => IMAGES.test(id) || !OTHERS.test(id);
