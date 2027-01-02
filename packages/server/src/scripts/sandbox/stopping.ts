import type { Given } from "./given.ts";

/** `AbortSignal` and its controller, and `stoppableTools`, by which `explain.ts` asks for calls that take one. */
export function installStopping({ now, install }: Given) {
  /** When a time from now is over. A text would be put behind the number, and be a time in thousands of years. */
  const deadlineIn = (milliseconds: unknown): number => {
    if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds)) {
      throw new TypeError("A timeout is a number of milliseconds");
    }
    return now() + milliseconds;
  };

  /** Tells who listens that something is to be stopped. There are no timers, so one with a time only knows that. */
  class AbortSignal {
    #listeners: Array<(event: { readonly type: "abort" }) => void> = [];
    #isAborted = false;
    #reason: unknown;
    onabort: ((event: { readonly type: "abort" }) => void) | null = null;
    /** Until when, in milliseconds since the epoch. */
    deadline: number | null = null;
    static timeout(milliseconds: unknown) {
      const signal = new AbortSignal();
      signal.deadline = deadlineIn(milliseconds);
      return signal;
    }
    static abort(reason?: unknown) {
      const signal = new AbortSignal();
      signal.end(reason);
      return signal;
    }
    static any(signals: Iterable<AbortSignal>) {
      const all = Array.from(signals);
      const signal = new AbortSignal();
      const deadlines = all.flatMap(({ deadline }) => (deadline === null ? [] : [deadline]));
      signal.deadline = deadlines.length === 0 ? null : Math.min(...deadlines);
      for (const one of all) {
        if (one.aborted) {
          signal.end(one.reason);
        }
        one.addEventListener("abort", () => signal.end(one.reason));
      }
      return signal;
    }
    get aborted() {
      return this.#isAborted || (this.deadline !== null && now() >= this.deadline);
    }
    get reason() {
      return this.#reason;
    }
    end(reason: unknown = abortError("This was stopped")) {
      if (this.#isAborted) {
        return;
      }
      this.#isAborted = true;
      this.#reason = reason;
      const event = { type: "abort" } as const;
      this.onabort?.(event);
      for (const listener of this.#listeners.splice(0)) {
        listener(event);
      }
    }
    addEventListener(type: string, listener: (event: { readonly type: "abort" }) => void) {
      if (type === "abort" && !this.#isAborted) {
        this.#listeners.push(listener);
      }
    }
    removeEventListener(_type: string, listener: (event: { readonly type: "abort" }) => void) {
      this.#listeners = this.#listeners.filter((one) => one !== listener);
    }
    throwIfAborted() {
      if (this.aborted) {
        throw this.#reason ?? abortError("Its time was over");
      }
    }
  }
  const abortError = (message: string) => Object.assign(new Error(message), { name: "AbortError" });
  class AbortController {
    readonly signal = new AbortSignal();
    abort(reason?: unknown) {
      this.signal.end(reason);
    }
  }

  type Called = (...args: ReadonlyArray<unknown>) => Promise<unknown>;
  /** The tools, whose calls take how they are stopped after their arguments. Without that they are the calls they were. */
  const stoppableTools = (real: object, callStoppable: Called, stop: Called) => {
    let calls = 0;

    /** Its own for a tool that is called as Claude Agent, Antigravity or OpenCode shows it to the model. */
    const ownName = (name: string | symbol) => {
      const own = typeof name === "string" ? name.replace(/^(?:mcp__loft__|mcp_loft_tools_|loft_)/, "") : name;
      return !Reflect.has(real, name) && Reflect.has(real, own) ? own : name;
    };

    const wrap = (made: unknown, path: ReadonlyArray<string>): unknown =>
      typeof made !== "function"
        ? made
        : // Not around the tool itself: what is frozen has to be given as it is.
          new Proxy(() => undefined, {
            get: (_, name) => {
              const found: unknown = Reflect.get(made, name);
              return typeof name === "string" ? wrap(found, [...path, name]) : found;
            },
            has: (_, name) => Reflect.has(made, name),
            apply: (_, self, args: ReadonlyArray<unknown>) => {
              const [input, how] = args;
              // SAFETY: what a script gives there is looked at as it is used, and what is wrong fails for that script.
              const { signal, timeout } = (typeof how === "object" && how !== null ? how : {}) as {
                readonly signal?: AbortSignal;
                readonly timeout?: unknown;
              };
              if (signal === undefined && timeout === undefined) {
                return Reflect.apply(made, self, args);
              }
              signal?.throwIfAborted();
              calls += 1;
              const tag = calls;
              const times = [signal?.deadline ?? null, timeout === undefined ? null : deadlineIn(timeout)];
              const known = times.filter((time) => time !== null);
              const answer = callStoppable(
                tag,
                path.join("__"),
                input ?? {},
                known.length === 0 ? null : Math.min(...known),
              );
              if (signal === undefined) {
                return answer;
              }
              const end = () => void stop(tag);
              signal.addEventListener("abort", end);
              return answer.then(
                (value) => {
                  signal.removeEventListener("abort", end);
                  return value;
                },
                (error: unknown) => {
                  signal.removeEventListener("abort", end);
                  throw signal.aborted && error instanceof Error ? abortError(error.message) : error;
                },
              );
            },
          });
    return new Proxy(
      {},
      {
        get: (_, written) => {
          const name = ownName(written);
          const found: unknown = Reflect.get(real, name);
          return typeof name === "string" ? wrap(found, [name]) : found;
        },
        has: (_, name) => Reflect.has(real, ownName(name)),
        ownKeys: () => Reflect.ownKeys(real),
        getOwnPropertyDescriptor: (_, name) =>
          Reflect.has(real, name)
            ? { value: wrap(Reflect.get(real, name), [String(name)]), enumerable: true, configurable: true }
            : undefined,
      },
    );
  };

  install({ AbortController, AbortSignal, stoppableTools });
}
