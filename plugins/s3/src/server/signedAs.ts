import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";

import type { Bucket } from "../Bucket.ts";

/** Something of the client of S3, before it is said where and as whom. */
export type Operation<A, E> = Effect.Effect<A, E, Credentials | HttpClient.HttpClient>;

/** An access key: its ID, and its secret. */
export interface AccessKey {
  readonly username: string;
  readonly token: Redacted.Redacted;
}

/** Does it at a service, signed here with the key. */
export const signedAs =
  (http: HttpClient.HttpClient, { endpoint, region }: Pick<Bucket, "endpoint" | "region">, key: AccessKey) =>
  <A, E>(operation: Operation<A, E>): Effect.Effect<A, E> =>
    operation.pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(Endpoint, Effect.succeed(endpoint)),
      Effect.provideService(
        Credentials,
        Effect.succeed({
          accessKeyId: Redacted.make(key.username),
          secretAccessKey: key.token,
          sessionToken: undefined,
          region,
        }),
      ),
    );
