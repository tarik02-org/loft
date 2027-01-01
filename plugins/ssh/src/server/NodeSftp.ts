import type { SFTPWrapper, Stats } from "ssh2";

import { taggedReason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

/** What a host says of a file, by the numbers of the protocol. */
export class SftpRefusal extends Schema.TaggedError<SftpRefusal>()("SftpRefusal", {
  reason: Schema.Union([taggedReason("Missing"), taggedReason("Forbidden"), taggedReason("Other")]),
  message: Schema.String,
}) {}

const REASONS: Readonly<Record<number, SftpRefusal["reason"]>> = { 2: { _tag: "Missing" }, 3: { _tag: "Forbidden" } };
const refusalOf = (error: Error): SftpRefusal =>
  new SftpRefusal({
    reason: ("code" in error && typeof error.code === "number" ? REASONS[error.code] : undefined) ?? { _tag: "Other" },
    message: error.message,
  });

type Answer<A> = (error: Error | null | undefined, value: A) => void;
/** Asks for one thing. The library has no way to take a question back, so nobody waits for it any more then. */
const asked = <A>(ask: (answer: Answer<A>) => void): Effect.Effect<A, SftpRefusal> =>
  Effect.callback((resume) => {
    ask((error, value) => {
      resume(error instanceof Error ? Effect.fail(refusalOf(error)) : Effect.succeed(value));
    });
  });

/** In one request, which every server takes. */
const PIECE = 32 * 1024;
/** So many are on their way at once, or a far host would be slow. */
const AT_ONCE = 32;

const piecesOf = (from: number, length: number) =>
  Array.from({ length: Math.ceil(length / PIECE) }, (_, index) => ({
    at: from + index * PIECE,
    size: Math.min(PIECE, length - index * PIECE),
  }));

/** The questions of SFTP, as effects. */
export const sftpOf = (sftp: SFTPWrapper) => {
  const opened = (path: string, flags: "r" | "r+" | "w" | "a") =>
    Effect.acquireRelease(
      asked<Buffer>((answer) => {
        sftp.open(path, flags, answer);
      }),
      (handle) =>
        Effect.ignore(
          asked<void>((answer) => {
            sftp.close(handle, (error) => {
              answer(error, undefined);
            });
          }),
        ),
    );
  /** A server may answer with less than it was asked for. */
  const readAt = (handle: Buffer, at: number, size: number): Effect.Effect<Uint8Array, SftpRefusal> =>
    Effect.gen(function* () {
      const bytes = Buffer.alloc(size);
      for (let there = 0; there < size;) {
        const count = yield* asked<number>((answer) => {
          sftp.read(handle, bytes, there, size - there, at + there, (error, read) => {
            answer(error, read);
          });
        });
        if (count === 0) {
          return yield* new SftpRefusal({
            reason: { _tag: "Other" },
            message: "the file became shorter meanwhile",
          });
        }
        there += count;
      }
      return bytes;
    });
  return {
    realPath: (path: string) =>
      asked<string>((answer) => {
        sftp.realpath(path, answer);
      }),
    entries: (path: string) =>
      asked<ReadonlyArray<{ readonly filename: string; readonly attrs: Stats }>>((answer) => {
        sftp.readdir(path, answer);
      }),
    /** Of a link, what it leads to. */
    stat: (path: string) =>
      asked<Stats>((answer) => {
        sftp.stat(path, answer);
      }),
    lstat: (path: string) =>
      asked<Stats>((answer) => {
        sftp.lstat(path, answer);
      }),
    /** In order, and nothing is asked for that nobody takes. */
    read: (path: string, from: number, length: number) =>
      Stream.unwrap(
        Effect.map(opened(path, "r"), (handle) =>
          Stream.fromIterable(piecesOf(from, length)).pipe(
            Stream.mapEffect(({ at, size }) => readAt(handle, at, size), { concurrency: AT_ONCE }),
          ),
        ),
      ),
    /** Writes bytes from there on. What is told as written is so without a gap. */
    write: Effect.fnUntraced(function* <E>(
      path: string,
      flags: "r+" | "w",
      from: number,
      bytes: Stream.Stream<Uint8Array, E>,
      onWritten: (to: number) => void,
    ) {
      const handle = yield* opened(path, flags);
      let at = from;
      yield* bytes.pipe(
        Stream.flatMap((chunk) =>
          Stream.fromIterable(
            piecesOf(0, chunk.length).map((piece) => chunk.subarray(piece.at, piece.at + piece.size)),
          ),
        ),
        Stream.map((piece) => {
          const start = at;
          at += piece.length;
          return { start, piece };
        }),
        Stream.mapEffect(
          ({ start, piece }) =>
            Effect.as(
              asked<void>((answer) => {
                sftp.write(handle, Buffer.from(piece), 0, piece.length, start, (error) => {
                  answer(error, undefined);
                });
              }),
              start + piece.length,
            ),
          { concurrency: AT_ONCE },
        ),
        Stream.runForEach((to) =>
          Effect.sync(() => {
            onWritten(to);
          }),
        ),
      );
    }, Effect.scoped),
    makeFolder: (path: string) =>
      asked<void>((answer) => {
        sftp.mkdir(path, (error) => {
          answer(error, undefined);
        });
      }),
    /** Most servers refuse it where there is something already. */
    rename: (from: string, to: string) =>
      asked<void>((answer) => {
        sftp.rename(from, to, (error) => {
          answer(error, undefined);
        });
      }),
    /** Over what is there, at once. Only OpenSSH has it. */
    renameOver: (from: string, to: string) =>
      asked<void>((answer) => {
        // ssh2 throws synchronously if the host lacks posix-rename.
        try {
          sftp.ext_openssh_rename(from, to, (error) => {
            answer(error, undefined);
          });
        } catch (cause) {
          answer(cause instanceof Error ? cause : new Error("Cannot replace the file"), undefined);
        }
      }),
    setMode: (path: string, mode: number) =>
      asked<void>((answer) => {
        sftp.chmod(path, mode, (error) => {
          answer(error, undefined);
        });
      }),
    removeFile: (path: string) =>
      asked<void>((answer) => {
        sftp.unlink(path, (error) => {
          answer(error, undefined);
        });
      }),
    removeFolder: (path: string) =>
      asked<void>((answer) => {
        sftp.rmdir(path, (error) => {
          answer(error, undefined);
        });
      }),
  };
};
export type Sftp = ReturnType<typeof sftpOf>;
