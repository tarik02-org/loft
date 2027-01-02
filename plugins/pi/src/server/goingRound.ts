import { lazyStream } from "@earendil-works/pi-ai/api/lazy";
import type { Provider } from "@earendil-works/pi-ai/models";
import type { AssistantMessageEvent } from "@earendil-works/pi-ai";

/** Thoughts in a row in one answer. Of 47,000 answers that ended well, one had more than 139. */
const MOST_THOUGHTS = 300;
export const WENT_ROUND = `Loft ended this answer, as the model went round in its thoughts: ${MOST_THOUGHTS} in a row, without a word or a call between them.`;

/** Ends an answer that only goes on in thoughts. Some do until the provider cuts them off, after a quarter of an hour. */
export const endingRounds = (provider: Provider): Provider => ({
  ...provider,
  streamSimple: (model, context, options) => {
    const ending = new AbortController();
    const signal = options?.signal === undefined ? ending.signal : AbortSignal.any([options.signal, ending.signal]);
    let thoughts = 0;
    const onEvent = (event: AssistantMessageEvent) => {
      const saysSomething =
        event.type === "text_delta" ? event.delta !== "" : event.type === "text_end" && event.content !== "";
      if (saysSomething || event.type === "toolcall_start") {
        thoughts = 0;
      } else if (event.type === "thinking_start") {
        thoughts += 1;
        if (thoughts >= MOST_THOUGHTS) {
          ending.abort();
        }
      } else if (event.type === "error" && ending.signal.aborted && options?.signal?.aborted !== true) {
        event.reason = "error";
        event.error.stopReason = "error";
        event.error.errorMessage = WENT_ROUND;
      }
    };
    return lazyStream(
      model,
      () => Promise.resolve(provider.streamSimple(model, context, { ...options, signal })),
      { onEvent },
      signal,
    );
  },
});
