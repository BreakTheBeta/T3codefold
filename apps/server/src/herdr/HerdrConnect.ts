// @effect-diagnostics nodeBuiltinImport:off - Core listens on a Unix socket.
import * as NodeNet from "node:net";

import {
  HerdrConnectError,
  type HerdrConnectSnapshot,
  type HerdrConversation,
  type HerdrConversationTarget,
  HerdrCoreFleet,
  HerdrCoreHello,
  HerdrCoreTerminal,
  type HerdrPromptInput,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isSessionId, transcriptProvider } from "@t3tools/shared/herdrTranscript";
import { makeHerdrPanes } from "./HerdrPanes.ts";
import { makeReadHerdrConversation } from "./HerdrConversation.ts";

export class HerdrConnect extends Context.Service<
  HerdrConnect,
  {
    readonly snapshot: Effect.Effect<HerdrConnectSnapshot, HerdrConnectError>;
    readonly openPane: ReturnType<typeof makeHerdrPanes>["openPane"];
    readonly paneInput: ReturnType<typeof makeHerdrPanes>["paneInput"];
    readonly conversation: (
      target: typeof HerdrConversationTarget.Type,
    ) => Effect.Effect<typeof HerdrConversation.Type, HerdrConnectError>;
    readonly send: (input: typeof HerdrPromptInput.Type) => Effect.Effect<void, HerdrConnectError>;
  }
>()("t3/herdr/HerdrConnect") {}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const decodeHello = decode(HerdrCoreHello);
const decodeFleet = decode(HerdrCoreFleet);
const decodeTerminal = decode(HerdrCoreTerminal);
const decodeSent = decode(Schema.Struct({ turn: Schema.Number }));
const isHerdrConnectError = Schema.is(HerdrConnectError);

function failure(code: HerdrConnectError["code"]) {
  return new HerdrConnectError({ code });
}

function decode<S extends Schema.Decoder<unknown>>(schema: S) {
  const parse = Schema.decodeUnknownSync(schema);
  return (result: unknown): S["Type"] => {
    try {
      return parse(result);
    } catch {
      throw failure("invalid-reply");
    }
  };
}

type Request = (method: string, params: object) => Promise<unknown>;
const decodeReply = decode(
  Schema.Struct({
    jsonrpc: Schema.Literal("2.0"),
    id: Schema.optional(Schema.Number),
    result: Schema.optional(Schema.Unknown),
  }),
);

function withCore<A>(
  socketPath: string,
  operation: (request: Request) => Promise<A>,
  delivery = false,
) {
  return Effect.tryPromise({
    try: async (signal) => {
      const socket = NodeNet.createConnection(socketPath);
      let nextId = 0;
      let bytes = 0;
      let buffered = "";
      let scanned = 0;
      let stopped: HerdrConnectError | undefined;
      let pending:
        | { id: number; resolve(result: unknown): void; reject(error: HerdrConnectError): void }
        | undefined;

      const stop = (error: HerdrConnectError) => {
        stopped ??= error;
        pending?.reject(stopped);
        pending = undefined;
        socket.destroy();
      };
      const timeout = delivery ? "delivery-unknown" : "timeout";
      const abort = () => stop(failure(timeout));
      signal.addEventListener("abort", abort, { once: true });
      socket.setEncoding("utf8");
      socket.on("error", () => stop(failure("unreachable")));
      socket.on("end", () => stop(failure("unreachable")));
      socket.on("data", (chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > MAX_RESPONSE_BYTES) {
          stop(failure("invalid-reply"));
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
            if (pending && reply.id === pending.id) {
              const current = pending;
              pending = undefined;
              if (reply.result === undefined) current.reject(failure("unavailable"));
              else current.resolve(reply.result);
            }
          } catch {
            stop(failure("invalid-reply"));
            return;
          }
        }
      });

      try {
        return await operation(
          (method, params) =>
            new Promise((resolve, reject) => {
              if (stopped) {
                reject(stopped);
                return;
              }
              const id = ++nextId;
              pending = { id, resolve, reject };
              socket.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
            }),
        );
      } finally {
        signal.removeEventListener("abort", abort);
        socket.destroy();
      }
    },
    catch: (error) => (isHerdrConnectError(error) ? error : failure("unreachable")),
  }).pipe(
    Effect.timeoutOrElse({
      duration: delivery ? "75 seconds" : "5 seconds",
      orElse: () => Effect.fail(failure(delivery ? "delivery-unknown" : "timeout")),
    }),
  );
}

async function hello(request: Request, expectedCoreId?: string) {
  const result = decodeHello(await request("hello", { generation: 1, framed: false }));
  if (expectedCoreId && result.core.id !== expectedCoreId) throw failure("wrong-core");
  return result;
}

type Terminal = typeof HerdrCoreTerminal.Type;
function providerOf(terminal: Terminal) {
  return transcriptProvider(terminal.status?.app) ?? transcriptProvider(terminal.foreground?.name);
}

function sessionOf(terminal: Terminal) {
  const session = terminal.labels["herd.session"];
  return isSessionId(session) && providerOf(terminal) ? session : undefined;
}

function canSend(terminal: Terminal, methods: readonly string[]) {
  return (
    terminal.state === "live" &&
    (terminal.status?.state === "idle" || terminal.status?.state === "working") &&
    methods.includes("terminal.get") &&
    methods.includes("terminal.send")
  );
}

export const layer = Layer.effect(
  HerdrConnect,
  Effect.gen(function* () {
    const readHerdrConversation = yield* makeReadHerdrConversation;
    const configuredPath = yield* Config.option(Config.String("T3CODE_HERDR_SOCKET"));
    const control = yield* Config.Boolean("T3CODE_HERDR_ALLOW_CONTROL").pipe(
      Config.withDefault(false),
    );
    const socketPath = Option.getOrUndefined(configuredPath)?.trim();

    const snapshot = !socketPath
      ? Effect.succeed({ status: "unconfigured" } as const)
      : withCore<HerdrConnectSnapshot>(socketPath, async (request) => {
          const { core, methods } = await hello(request);
          if (!methods.includes("terminal.list")) throw failure("unsupported");
          const { terminals } = decodeFleet(await request("terminal.list", { all: true }));
          return {
            status: "connected",
            core,
            terminals: terminals.map((terminal) => ({
              address: terminal.address,
              name: terminal.labels["herd.name"] || terminal.name || terminal.address,
              group: terminal.labels["herd.tab"] ?? null,
              provider: terminal.status?.app ?? terminal.foreground?.name ?? null,
              state: terminal.reason ?? terminal.status?.state ?? terminal.state,
              workingDirectory: terminal.cwd,
              session: sessionOf(terminal),
              ...(control ? { canSend: canSend(terminal, methods) } : {}),
            })),
          };
        });

    return HerdrConnect.of({
      ...makeHerdrPanes(socketPath, control),
      snapshot,
      conversation: Effect.fn("HerdrConnect.conversation")(function* ({
        coreId,
        terminal,
        session,
      }) {
        if (!socketPath) return yield* failure("unavailable");
        const current = yield* withCore(socketPath, async (request) => {
          const { methods } = await hello(request, coreId);
          if (!methods.includes("terminal.get")) throw failure("unsupported");
          return decodeTerminal(await request("terminal.get", { terminal }));
        });
        const provider = providerOf(current);
        if (!provider || sessionOf(current) !== session) {
          return { status: "unavailable" } as const;
        }
        return yield* readHerdrConversation(provider, session);
      }),
      send: Effect.fn("HerdrConnect.send")(function* ({ coreId, terminal, session, text }) {
        if (!control) return yield* failure("read-only");
        if (!socketPath || !text.trim()) return yield* failure("unavailable");
        yield* withCore(
          socketPath,
          async (request) => {
            const { methods } = await hello(request, coreId);
            if (!methods.includes("terminal.get")) throw failure("unsupported");
            const current = decodeTerminal(await request("terminal.get", { terminal }));
            if (!canSend(current, methods) || sessionOf(current) !== session) {
              throw failure("unavailable");
            }
            try {
              decodeSent(
                await request("terminal.send", {
                  terminal: current.address,
                  text,
                  force: false,
                  wait: false,
                  if: current.status?.state,
                }),
              );
            } catch {
              throw failure("delivery-unknown");
            }
          },
          true,
        );
      }),
    });
  }),
);
