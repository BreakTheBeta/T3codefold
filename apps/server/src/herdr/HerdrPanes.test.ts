import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthSessionId } from "@t3tools/contracts";
import { encodeFrame, FRAME } from "@t3tools/shared/herdrAttachStream";
import * as NodeNet from "node:net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Queue from "effect/Queue";

import { makeHerdrPanes } from "./HerdrPanes.ts";

it.live.each([false, true])("scopes a Herdr pane input to its owner (writable: %s)", (writable) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-hcp-" });
    const socketPath = path.join(dir, "core.sock");
    const requests: unknown[] = [];
    const server = yield* Effect.acquireRelease(
      Effect.callback<NodeNet.Server, Error>((resume) => {
        const instance = NodeNet.createServer({ allowHalfOpen: false }, (socket) => {
          let pending = Buffer.alloc(0);
          let hello = false;
          socket.on("data", (bytes) => {
            pending = Buffer.concat([pending, bytes]);
            if (!hello) {
              const end = pending.indexOf(10);
              if (end < 0) return;
              pending = pending.subarray(end + 1);
              hello = true;
              socket.write('{"jsonrpc":"2.0","id":0,"result":{"core":{"id":"test"}}}\n');
            }
            while (pending.length >= 9 && pending.length >= 9 + pending.readUInt32LE(5)) {
              const channel = pending.readUInt32LE(0);
              const kind = pending[4];
              const payload = pending.subarray(9, 9 + pending.readUInt32LE(5));
              pending = pending.subarray(9 + payload.length);
              if (kind !== FRAME.data) continue;
              if (channel === 0) {
                requests.push(JSON.parse(payload.toString()));
                socket.write(
                  encodeFrame(
                    0,
                    FRAME.data,
                    Buffer.from(
                      '{"jsonrpc":"2.0","id":1,"result":{"channel":5,"terminal":{"cols":80,"rows":24}}}',
                    ),
                  ),
                );
                const utf8 = Buffer.from("☃");
                socket.write(encodeFrame(5, FRAME.data, utf8.subarray(0, 1)));
                socket.write(encodeFrame(5, FRAME.data, utf8.subarray(1)));
              } else {
                socket.write(encodeFrame(5, FRAME.data, Buffer.from(payload.toString("hex"))));
              }
            }
          });
        });
        instance.once("error", (error) => resume(Effect.fail(error)));
        instance.listen(socketPath, () => resume(Effect.succeed(instance)));
      }),
      (instance) =>
        Effect.promise(() => new Promise<void>((resolve) => instance.close(() => resolve()))),
    );
    expect(server.listening).toBe(true);
    const owner = AuthSessionId.make("owner");
    const other = AuthSessionId.make("other");
    const panes = makeHerdrPanes(socketPath, true);
    const events =
      yield* Queue.unbounded<typeof import("@t3tools/contracts").HerdrPaneEvent.Type>();
    yield* panes
      .openPane(owner, writable, {
        coreId: "test",
        terminal: "t1",
        cols: 60,
        rows: 23,
      })
      .pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.forkScoped,
      );
    const first = yield* Queue.take(events);
    if (first.type !== "ready")
      return yield* Effect.die("The first pane event must open the lease.");
    expect(first.writable).toBe(writable);
    expect(requests).toMatchObject([{ method: "terminal.attach", params: { observe: !writable } }]);
    if (!writable)
      expect(yield* Queue.take(events)).toEqual({ type: "resize", cols: 80, rows: 24 });
    expect(yield* Queue.take(events)).toEqual({ type: "output", data: "☃" });
    const input = {
      streamId: first.streamId,
      type: "data" as const,
      data: "\xff",
      encoding: "binary" as const,
    };
    expect(yield* Effect.flip(panes.paneInput(other, input))).toMatchObject({
      code: "unavailable",
    });
    if (writable) {
      yield* panes.paneInput(owner, input);
      expect(yield* Queue.take(events)).toEqual({ type: "output", data: "ff" });
    } else {
      expect(yield* Effect.flip(panes.paneInput(owner, input))).toMatchObject({
        code: "read-only",
      });
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
