import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeNet from "node:net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as HerdrConnect from "./HerdrConnect.ts";

const testLayer = (env: Record<string, string>) =>
  HerdrConnect.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))));
const snapshot = (env: Record<string, string>) =>
  HerdrConnect.HerdrConnect.use((service) => service.snapshot).pipe(Effect.provide(testLayer(env)));

const decodeRequest = Schema.decodeUnknownSync(
  Schema.Struct({ id: Schema.Number, method: Schema.String, params: Schema.Unknown }),
);

it.effect("leaves Herdr Connect unconfigured when the socket is unset", () =>
  Effect.gen(function* () {
    expect(yield* snapshot({})).toEqual({ status: "unconfigured" });
  }),
);

it.live.each([
  { methods: ["terminal.list", "terminal.get", "terminal.send"], invalid: false, error: null },
  { methods: [], invalid: false, error: "unsupported" },
  { methods: ["terminal.list"], invalid: true, error: "invalid-reply" },
])("reads the configured Herdr socket with $methods and invalid=$invalid", (fixture) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-herdr-" });
    const socketPath =
      platform === "win32"
        ? `\\\\.\\pipe\\${path.basename(directory)}`
        : path.join(directory, "core.sock");
    const requests: ReturnType<typeof decodeRequest>[] = [];
    const session = "11111111-2222-3333-4444-555555555555";
    const terminal = {
      address: "worker-1",
      cwd: "/projects/t3",
      state: "live",
      status: { app: "codex", state: "working" },
      labels: { "herd.name": "Coder", "herd.tab": "Build", "herd.session": session },
    };
    const server = yield* Effect.acquireRelease(
      Effect.callback<NodeNet.Server, Error>((resume) => {
        const instance = NodeNet.createServer((socket) => {
          socket.setEncoding("utf8");
          let pending = "";
          socket.on("data", (chunk: string) => {
            pending += chunk;
            const lines = pending.split("\n");
            pending = lines.pop() ?? "";
            for (const line of lines) {
              const request = decodeRequest(JSON.parse(line));
              requests.push(request);
              const result =
                request.method === "hello"
                  ? {
                      generation: 1,
                      core: { id: "core-1", name: "Crew" },
                      methods: fixture.methods,
                      features: [],
                    }
                  : request.method === "terminal.list"
                    ? { terminals: fixture.invalid ? [null] : [terminal] }
                    : request.method === "terminal.get"
                      ? terminal
                      : { turn: 1 };
              socket.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\n");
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

    const config = { T3CODE_HERDR_SOCKET: socketPath };
    if (fixture.error) {
      expect(yield* Effect.flip(snapshot(config))).toMatchObject({ code: fixture.error });
    } else {
      expect(yield* snapshot(config)).toEqual({
        status: "connected",
        core: { id: "core-1", name: "Crew" },
        terminals: [
          {
            address: "worker-1",
            name: "Coder",
            group: "Build",
            provider: "codex",
            state: "working",
            workingDirectory: "/projects/t3",
            session,
          },
        ],
      });
    }
    expect(requests).toEqual([
      { id: 1, method: "hello", params: { generation: 1, framed: false } },
      ...(fixture.methods.length
        ? [{ id: 2, method: "terminal.list", params: { all: true } }]
        : []),
    ]);
    if (fixture.error) return;

    const codexHome = path.join(directory, "codex");
    const logs = path.join(codexHome, "sessions", "2026", "12", "03");
    yield* fs.makeDirectory(logs, { recursive: true });
    yield* fs.writeFileString(
      path.join(logs, `rollout-2026-12-03-${session}.jsonl`),
      JSON.stringify({
        type: "response_item",
        payload: { type: "message", role: "assistant", content: [{ text: "Core fixture reply" }] },
      }) +
        "\n" +
        JSON.stringify({
          type: "response_item",
          payload: {
            type: "function_call_output",
            call_id: "large-result",
            output: "x".repeat(300 * 1024),
          },
        }) +
        "\n",
    );
    const target = { coreId: "core-1", terminal: terminal.address, session };
    const prompt = { ...target, text: "Check the fixture." };
    yield* HerdrConnect.HerdrConnect.use((service) =>
      Effect.gen(function* () {
        expect(yield* Effect.flip(service.send(prompt))).toMatchObject({ code: "read-only" });
        expect(yield* service.conversation({ ...target, session: "old-session" })).toEqual({
          status: "unavailable",
        });
        expect(yield* service.conversation(target)).toMatchObject({
          status: "available",
          truncated: false,
          messages: expect.arrayContaining([
            { text: "Core fixture reply", role: "assistant", id: expect.any(String) },
          ]),
        });
      }),
    ).pipe(Effect.provide(testLayer({ ...config, CODEX_HOME: codexHome })));
    yield* HerdrConnect.HerdrConnect.use((service) =>
      Effect.gen(function* () {
        expect(yield* Effect.flip(service.send({ ...prompt, coreId: "old-core" }))).toMatchObject({
          code: "wrong-core",
        });
        expect(
          yield* Effect.flip(service.send({ ...prompt, session: "old-session" })),
        ).toMatchObject({
          code: "unavailable",
        });
        yield* service.send(prompt);
      }),
    ).pipe(Effect.provide(testLayer({ ...config, T3CODE_HERDR_ALLOW_CONTROL: "true" })));
    expect(requests.filter((request) => request.method === "terminal.send")).toEqual([
      {
        id: 3,
        method: "terminal.send",
        params: {
          terminal: "worker-1",
          text: prompt.text,
          force: false,
          wait: false,
          if: "working",
        },
      },
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
