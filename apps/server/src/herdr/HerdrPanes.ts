// oxlint-disable effecttsgo/node-builtin-import -- Generate an opaque lease ID for each Core viewer.
import * as NodeCrypto from "node:crypto";
import {
  HerdrConnectError,
  type AuthSessionId,
  type HerdrPaneEvent,
  type HerdrPaneInput,
  type HerdrPaneOpen,
} from "@t3tools/contracts";
import { HerdrAttachStream } from "@t3tools/shared/herdrAttachStream";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

export function makeHerdrPanes(socketPath: string | undefined, control: boolean) {
  const viewers = new Map<
    string,
    {
      readonly owner: AuthSessionId;
      readonly writable: boolean;
      readonly stream: HerdrAttachStream;
    }
  >();

  const paneInput = Effect.fn("HerdrConnect.paneInput")(function* (
    owner: AuthSessionId,
    input: typeof HerdrPaneInput.Type,
  ) {
    const viewer = viewers.get(input.streamId);
    if (!viewer || viewer.owner !== owner) {
      return yield* new HerdrConnectError({ code: "unavailable" });
    }
    if (!viewer.writable) return yield* new HerdrConnectError({ code: "read-only" });
    viewer.stream.input(input);
  });

  const openPane = (owner: AuthSessionId, canOperate: boolean, input: typeof HerdrPaneOpen.Type) =>
    Stream.callback<typeof HerdrPaneEvent.Type, HerdrConnectError>(
      (queue) =>
        Effect.gen(function* () {
          if (
            !socketPath ||
            [...viewers.values()].filter((viewer) => viewer.owner === owner).length >= 8
          ) {
            return yield* new HerdrConnectError({ code: "unavailable" });
          }
          const streamId = NodeCrypto.randomUUID();
          const writable = control && canOperate;
          const decoder = new TextDecoder();
          const publish = (event: typeof HerdrPaneEvent.Type) => {
            if (!Queue.offerUnsafe(queue, event)) {
              Queue.failCauseUnsafe(
                queue,
                Cause.fail(new HerdrConnectError({ code: "unavailable" })),
              );
              viewers.get(streamId)?.stream.close("viewer fell behind");
              return false;
            }
            return true;
          };
          const stream = yield* Effect.acquireRelease(
            Effect.sync(() => {
              const attached = new HerdrAttachStream(
                {
                  streamId,
                  socketPath,
                  expectedCoreId: input.coreId,
                  terminal: input.terminal,
                  cols: input.cols,
                  rows: input.rows,
                  observe: !writable,
                  display: {},
                },
                (event) => {
                  switch (event.type) {
                    case "data":
                      for (let start = 0; start < event.data.length; start += 16_384) {
                        const data = decoder.decode(event.data.subarray(start, start + 16_384), {
                          stream: true,
                        });
                        if (data && !publish({ type: "output", data })) break;
                      }
                      break;
                    case "resize":
                      publish({
                        type: "resize",
                        cols: Math.max(1, Math.min(event.cols, 500)),
                        rows: Math.max(1, Math.min(event.rows, 300)),
                      });
                      break;
                    case "close":
                      publish({ type: "closed" });
                      Queue.endUnsafe(queue);
                      break;
                  }
                },
                () => viewers.delete(streamId),
                () => publish({ type: "ready", streamId, writable }),
              );
              viewers.set(streamId, { owner, writable, stream: attached });
              return attached;
            }),
            (attached) => Effect.sync(() => attached.close("detached")),
          );
          yield* Effect.tryPromise({
            try: () => stream.opened,
            catch: () => new HerdrConnectError({ code: "unavailable" }),
          });
        }),
      { bufferSize: 96, strategy: "dropping" },
    );

  return { paneInput, openPane };
}
