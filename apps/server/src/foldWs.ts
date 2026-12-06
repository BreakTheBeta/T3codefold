import { FactoryError } from "@t3tools/contracts";
import * as Factory from "./factory/Factory.ts";
import {
  type AuthSessionId,
  FoldRpcGroup,
  ProviderRealtimeVoiceError,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as HerdrConnect from "./herdr/HerdrConnect.ts";
import { FleetBroker } from "./mcp/FleetBroker.ts";
import { FleetExecutor } from "./mcp/FleetExecutor.ts";
import { FleetRouter } from "./mcp/FleetRouter.ts";
import { RpcInstrumentation } from "./observability/RpcInstrumentation.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import { makeRealtimeVoiceSessionResolver } from "./orchestration-v2/RealtimeVoiceSession.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import * as VoiceCompanion from "./provider/VoiceCompanion.ts";
import * as Context from "effect/Context";

// Handlers register per group: a single handler map for the merged WsRpcGroup exceeds
// TypeScript's instantiation depth, so ws.ts registers UpstreamWsRpcGroup and this file FoldRpcGroup.
const ServerFoldWsRpcGroup = FoldRpcGroup.middleware(RpcInstrumentation);

/**
 * Fold's fleet and realtime voice handlers, spread into the socket's RPC
 * handlers. The fleet services are server-lifetime, so every socket shares one
 * fleet broker.
 */
export const makeFoldWsHandlers = Effect.fn("ws.makeFoldWsHandlers")(function* (input: {
  readonly sessionId: AuthSessionId;
  readonly canOperateTerminal?: boolean;
}) {
  const factory = yield* Factory.Factory;
  const herdr = yield* HerdrConnect.HerdrConnect;
  const voiceCompanion = yield* VoiceCompanion.VoiceCompanion;
  const fleetBroker = yield* FleetBroker;
  const fleetRouter = yield* FleetRouter;
  const fleetExecutor = yield* FleetExecutor;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const realtimeVoiceSession = yield* makeRealtimeVoiceSessionResolver({
    getThreadProjection: threadManagement.getThreadProjection,
    sessions: providerSessions,
  });
  const voiceError = (threadId: ThreadId, operation: ProviderRealtimeVoiceError["operation"]) =>
    new ProviderRealtimeVoiceError({ threadId, operation });
  const mapVoiceError = <A, E>(
    threadId: ThreadId,
    operation: ProviderRealtimeVoiceError["operation"],
    effect: Effect.Effect<A, E>,
  ) =>
    effect.pipe(
      Effect.tapError((cause) =>
        Effect.logError("Provider realtime voice failed.", { threadId, operation, cause }),
      ),
      Effect.mapError(() => voiceError(threadId, operation)),
    );

  return FoldRpcGroup.of({
    [WS_METHODS.herdrConnectSnapshot]: () => herdr.snapshot,
    [WS_METHODS.herdrConnectConversation]: herdr.conversation,
    [WS_METHODS.herdrConnectSend]: herdr.send,
    [WS_METHODS.herdrPaneOpen]: (request) =>
      herdr.openPane(input.sessionId, input.canOperateTerminal === true, request),
    [WS_METHODS.herdrPaneInput]: (request) => herdr.paneInput(input.sessionId, request),
    [WS_METHODS.voiceCompanionStart]: (request) => voiceCompanion.start(input.sessionId, request),
    [WS_METHODS.voiceCompanionStop]: (request) => voiceCompanion.stop(input.sessionId, request),
    [WS_METHODS.voiceCompanionSelect]: (request) => voiceCompanion.select(input.sessionId, request),
    [WS_METHODS.voiceCompanionContext]: (request) =>
      voiceCompanion.context(input.sessionId, request),
    [WS_METHODS.voiceCompanionList]: (request) =>
      voiceCompanion.list(input.sessionId, request.threadId),
    [WS_METHODS.voiceCompanionEvents]: (request) => voiceCompanion.events(input.sessionId, request),
    [WS_METHODS.factorySetEnabled]: (input) => factory.setEnabled(input.enabled),
    [WS_METHODS.factorySubscribeBoard]: () => factory.subscribe({ kind: "user" }),
    [WS_METHODS.factoryEnsureCommander]: (input) => factory.ensureCommander(input.modelSelection),
    [WS_METHODS.factoryAnswerCard]: (input) => factory.decisions.answer({ kind: "user" }, input),
    [WS_METHODS.factoryWithdrawCard]: (input) =>
      factory.decisions.withdraw({ kind: "user" }, input.cardId),
    [WS_METHODS.factoryGetPayload]: (input) => factory.payload({ kind: "user" }, input.sha256),
    [WS_METHODS.factorySetAgentLifecycle]: (input) =>
      factory.agents.lifecycle({ kind: "user" }, input.agentId, input.state),
    [WS_METHODS.factoryUpsertTrigger]: (input) => factory.triggers.upsert({ kind: "user" }, input),
    [WS_METHODS.factoryRunTrigger]: (input) => factory.runTrigger({ kind: "user" }, input.id),
    [WS_METHODS.factorySetTriggerShadow]: (input) =>
      factory.shadowTrigger({ kind: "user" }, input.id, input.shadow),
    [WS_METHODS.factoryRetryWake]: (input) => factory.wakes.retry(input.wakeId),
    [WS_METHODS.factoryDeferWake]: (input) =>
      input.until === undefined
        ? Effect.fail(new FactoryError({ code: "invalid" }))
        : factory.wakes.defer({ kind: "user" }, input.wakeId, input.until),
    [WS_METHODS.factoryCancelLaneJob]: (input) => factory.lanes.cancel({ kind: "user" }, input.id),

    [WS_METHODS.fleetConnect]: (connect) =>
      Stream.unwrap(fleetBroker.connect(input.sessionId, connect)),
    [WS_METHODS.fleetRespond]: (response) => fleetBroker.respond(input.sessionId, response),
    [WS_METHODS.fleetExecute]: (request) => fleetExecutor.execute(request),
    // The CLI entry runs locally or routes; FleetRouter alone refuses local targets.
    [WS_METHODS.fleetInvoke]: (request) => fleetExecutor.invoke(request),
    [WS_METHODS.fleetEnvironments]: () => fleetRouter.environments,
    [WS_METHODS.providerRealtimeVoiceList]: ({ threadId }) =>
      mapVoiceError(
        threadId,
        "list voices",
        Effect.gen(function* () {
          const { runtime, providerThread } = yield* realtimeVoiceSession(
            threadId,
            "list voices",
            true,
          );
          if (!runtime.listRealtimeVoices) return yield* voiceError(threadId, "list voices");
          return yield* runtime.listRealtimeVoices({ providerThread });
        }),
      ),
    [WS_METHODS.providerRealtimeVoiceContext]: ({ threadId, callId, text }) =>
      mapVoiceError(
        threadId,
        "share context",
        Effect.gen(function* () {
          const { runtime, providerThread } = yield* realtimeVoiceSession(
            threadId,
            "share context",
          );
          if (!runtime.appendRealtimeVoiceContext)
            return yield* voiceError(threadId, "share context");
          return yield* runtime.appendRealtimeVoiceContext({ providerThread, callId, text });
        }),
      ),
    [WS_METHODS.providerRealtimeVoiceEvents]: ({ threadId }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { runtime, providerThread } = yield* realtimeVoiceSession(
            threadId,
            "subscribe",
            true,
          );
          if (!runtime.realtimeVoiceEvents) return yield* voiceError(threadId, "subscribe");
          return runtime.realtimeVoiceEvents({ providerThread });
        }),
      ).pipe(Stream.mapError(() => voiceError(threadId, "subscribe"))),
    [WS_METHODS.providerRealtimeVoiceStart]: ({ threadId, sdp, options }) =>
      mapVoiceError(
        threadId,
        "start",
        Effect.gen(function* () {
          const { runtime, providerThread } = yield* realtimeVoiceSession(threadId, "start", true);
          if (!runtime.startRealtimeVoice) return yield* voiceError(threadId, "start");
          return yield* runtime.startRealtimeVoice({
            providerThread,
            sdp,
            ...(options ? { options } : {}),
          });
        }),
      ),
    // Stopping never resumes a session and must work even after the thread was archived.
    [WS_METHODS.providerRealtimeVoiceStop]: ({ threadId }) =>
      mapVoiceError(
        threadId,
        "stop",
        Effect.gen(function* () {
          const projection = yield* threadManagement.getThreadProjection(threadId);
          const providerThread =
            projection.providerThreads.find(
              (candidate) => candidate.id === projection.thread.activeProviderThreadId,
            ) ?? projection.providerThreads.at(-1);
          const providerSessionId = providerThread?.providerSessionId;
          if (!providerThread || !providerSessionId) return yield* voiceError(threadId, "stop");
          const runtime = Option.getOrNull(yield* providerSessions.get(providerSessionId));
          if (!runtime?.stopRealtimeVoice) return yield* voiceError(threadId, "stop");
          return yield* runtime.stopRealtimeVoice({ providerThread });
        }),
      ),
  });
});

/**
 * Builds, once per server, the factory for each socket's Fold RPC layer. ws.ts merges
 * that layer beside its own handlers. The fleet services are server-lifetime: a lease
 * taken on one socket must be visible to MCP routing and to the other sockets.
 */
export const makeFoldWsRpcLayer = Effect.gen(function* () {
  const companionContext = yield* Layer.build(VoiceCompanion.layer);
  const voiceCompanion = Context.get(companionContext, VoiceCompanion.VoiceCompanion);
  const factory = yield* Factory.Factory;
  const fleetBroker = yield* FleetBroker;
  const fleetRouter = yield* FleetRouter;
  const fleetExecutor = yield* FleetExecutor;
  const herdr = Context.get(yield* Layer.build(HerdrConnect.layer), HerdrConnect.HerdrConnect);
  return (sessionId: AuthSessionId, canOperateTerminal: boolean) =>
    ServerFoldWsRpcGroup.toLayer(makeFoldWsHandlers({ sessionId, canOperateTerminal })).pipe(
      Layer.provide(Layer.succeed(VoiceCompanion.VoiceCompanion, voiceCompanion)),
      Layer.provide(Layer.succeed(Factory.Factory, factory)),
      Layer.provide(Layer.succeed(HerdrConnect.HerdrConnect, herdr)),
      Layer.provide(Layer.succeed(FleetBroker, fleetBroker)),
      Layer.provide(Layer.succeed(FleetRouter, fleetRouter)),
      Layer.provide(Layer.succeed(FleetExecutor, fleetExecutor)),
    );
});
