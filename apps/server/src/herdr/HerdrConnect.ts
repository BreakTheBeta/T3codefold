// @effect-diagnostics nodeBuiltinImport:off - Core listens on a Unix socket.
import * as NodeNet from "node:net";

import {
  HerdrConnectError,
  type HerdrConnectSnapshot,
  HerdrCoreFleet,
  HerdrCoreHello,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class HerdrConnect extends Context.Service<
  HerdrConnect,
  { readonly snapshot: Effect.Effect<HerdrConnectSnapshot, HerdrConnectError> }
>()("t3/herdr/HerdrConnect") {}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const decodeHello = Schema.decodeUnknownSync(HerdrCoreHello);
const decodeFleet = Schema.decodeUnknownSync(HerdrCoreFleet);
const decodeReply = Schema.decodeUnknownSync(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.optional(Schema.Number),
    result: Schema.optional(Schema.Unknown),
  }),
);

const readSnapshot = Effect.fn("HerdrConnect.readSnapshot")((path: string) =>
  Effect.callback<HerdrConnectSnapshot, HerdrConnectError>((resume) => {
    const socket = NodeNet.createConnection(path);
    let core: (typeof HerdrCoreHello.Type)["core"] | undefined;
    let buffered = "";
    let scanned = 0;
    let receivedBytes = 0;
    let settled = false;
    const finish = (result: Effect.Effect<HerdrConnectSnapshot, HerdrConnectError>) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resume(result);
    };
    const fail = (code: HerdrConnectError["code"]) =>
      finish(Effect.fail(new HerdrConnectError({ code })));
    const request = (id: number, method: string, params: object) =>
      socket.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");

    socket.setEncoding("utf8");
    socket.on("error", () => fail("unreachable"));
    socket.on("end", () => fail("unreachable"));
    socket.on("connect", () => request(1, "hello", { generation: 1, framed: false }));
    socket.on("data", (chunk: string) => {
      receivedBytes += Buffer.byteLength(chunk);
      if (receivedBytes > MAX_RESPONSE_BYTES) {
        fail("invalid-reply");
        return;
      }
      buffered += chunk;
      for (;;) {
        const end = buffered.indexOf("\n", scanned);
        if (end < 0) {
          scanned = buffered.length;
          return;
        }
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        scanned = 0;
        try {
          const reply = decodeReply(JSON.parse(line));
          if (!core && reply.id === 1) {
            const hello = decodeHello(reply.result);
            if (!hello.methods.includes("terminal.list")) {
              fail("unsupported");
              return;
            }
            core = hello.core;
            request(2, "terminal.list", { all: true });
          } else if (core && reply.id === 2) {
            const { terminals } = decodeFleet(reply.result);
            finish(
              Effect.succeed({
                status: "connected",
                core,
                terminals: terminals.map((terminal) => ({
                  address: terminal.address,
                  name: terminal.labels["herd.name"] || terminal.name || terminal.address,
                  group: terminal.labels["herd.tab"] ?? null,
                  provider: terminal.status?.app ?? null,
                  state: terminal.reason ?? terminal.status?.state ?? terminal.state,
                  workingDirectory: terminal.cwd,
                })),
              }),
            );
            return;
          }
        } catch {
          fail("invalid-reply");
          return;
        }
      }
    });
    return Effect.sync(() => {
      socket.destroy();
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: "5 seconds",
      orElse: () => Effect.fail(new HerdrConnectError({ code: "timeout" })),
    }),
  ),
);

export const layer = Layer.effect(
  HerdrConnect,
  Effect.gen(function* () {
    const path = yield* Config.option(Config.String("T3CODE_HERDR_SOCKET"));
    return HerdrConnect.of({
      snapshot: Option.match(path.pipe(Option.filter((value) => value.trim().length > 0)), {
        onNone: () => Effect.succeed({ status: "unconfigured" } as const),
        onSome: readSnapshot,
      }),
    });
  }),
);
