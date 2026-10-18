import { ROUTINE_WEBHOOK_PATH_PREFIX } from "@akeru/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/unstable/http";

import { RoutineTriggers, type WebhookPayload } from "./RoutineTriggers.ts";

/** Largest webhook body a routine accepts; the rest is cut off. */
export const ROUTINE_WEBHOOK_MAX_BYTES = 64 * 1024;

export const ROUTINE_WEBHOOK_PATH = `${ROUTINE_WEBHOOK_PATH_PREFIX}:hookId`;

/** Reads at most `ROUTINE_WEBHOOK_MAX_BYTES` of a body and says whether more was sent. */
export async function readCappedBody(
  request: Request,
): Promise<{ readonly body: Uint8Array; readonly truncated: boolean }> {
  const reader = request.body?.getReader();
  if (!reader) return { body: new Uint8Array(0), truncated: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { body: Buffer.concat(chunks), truncated: false };
    const room = ROUTINE_WEBHOOK_MAX_BYTES - size;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room));
      void reader.cancel().catch(() => undefined);
      return { body: Buffer.concat(chunks), truncated: true };
    }
    chunks.push(value);
    size += value.byteLength;
  }
}

const json = (status: number, body: Record<string, unknown>) =>
  HttpServerResponse.jsonUnsafe(body, { status });

/**
 * `POST /api/routines/hooks/<hookId>` starts a webhook routine. The secret hook
 * id is the only credential, so the route needs no session. It answers 202 as
 * soon as the call is queued; the run starts in the background.
 */
export const routineWebhookRouteLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const triggers = yield* Effect.serviceOption(RoutineTriggers);
    const handler = Effect.gen(function* () {
      if (Option.isNone(triggers)) return json(404, { error: "Not found" });
      const params = yield* HttpRouter.schemaPathParams(
        Schema.Struct({ hookId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{16,64}$/)) }),
      ).pipe(Effect.option);
      if (Option.isNone(params)) return json(404, { error: "Not found" });
      const request = yield* HttpServerRequest.HttpServerRequest;
      const webRequest = yield* HttpServerRequest.toWeb(request).pipe(Effect.option);
      if (Option.isNone(webRequest)) return json(400, { error: "Bad request" });
      const read = yield* Effect.tryPromise(() => readCappedBody(webRequest.value)).pipe(
        Effect.option,
      );
      if (Option.isNone(read)) return json(400, { error: "Could not read the request body" });
      const payload: WebhookPayload = {
        contentType: webRequest.value.headers.get("content-type"),
        body: read.value.body,
        truncated: read.value.truncated,
      };
      const outcome = yield* triggers.value.acceptWebhook(params.value.hookId, payload);
      if (outcome === "not-found") return json(404, { error: "Not found" });
      if (outcome === "inactive") return json(409, { error: "This routine is off." });
      return json(202, { accepted: true, truncated: read.value.truncated });
    });
    yield* router.add("POST", ROUTINE_WEBHOOK_PATH, handler);
  }),
);
