import * as Schema from "effect/Schema";

const MaybeText = Schema.optional(Schema.NullOr(Schema.String));

export const HerdrCoreHello = Schema.Struct({
  generation: Schema.Literal(1),
  core: Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String }),
  methods: Schema.Array(Schema.String),
  features: Schema.Array(Schema.String),
});

export const HerdrCoreTerminal = Schema.Struct({
  address: Schema.NonEmptyString,
  name: MaybeText,
  parent: MaybeText,
  cwd: Schema.String,
  state: Schema.String,
  reason: MaybeText,
  status: Schema.optional(
    Schema.NullOr(Schema.Struct({ state: Schema.String, app: MaybeText, kind: MaybeText })),
  ),
  labels: Schema.Record(Schema.String, Schema.String),
  foreground: Schema.optional(
    Schema.NullOr(Schema.Struct({ name: Schema.String, cwd: MaybeText })),
  ),
});

export const HerdrCoreFleet = Schema.Struct({
  terminals: Schema.Array(HerdrCoreTerminal),
});

export const HerdrConnectSnapshot = Schema.Union([
  Schema.Struct({ status: Schema.Literal("unconfigured") }),
  Schema.Struct({
    status: Schema.Literal("connected"),
    core: HerdrCoreHello.fields.core,
    terminals: Schema.Array(
      Schema.Struct({
        address: Schema.NonEmptyString,
        name: Schema.NonEmptyString,
        group: Schema.NullOr(Schema.String),
        provider: Schema.NullOr(Schema.String),
        state: Schema.String,
        workingDirectory: Schema.String,
        session: Schema.optional(Schema.String),
        canSend: Schema.optional(Schema.Boolean),
      }),
    ),
  }),
]);

export type HerdrConnectSnapshot = typeof HerdrConnectSnapshot.Type;

export const HerdrConversationTarget = Schema.Struct({
  coreId: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  terminal: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
  session: Schema.NonEmptyString.check(Schema.isMaxLength(80)),
});
export const HerdrPromptInput = Schema.Struct({
  ...HerdrConversationTarget.fields,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(16_384)),
});
export const HerdrConversation = Schema.Union([
  Schema.Struct({ status: Schema.Literal("unavailable") }),
  Schema.Struct({
    status: Schema.Literal("available"),
    truncated: Schema.Boolean,
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        role: Schema.Literals(["user", "assistant"]),
        text: Schema.String,
      }),
    ),
  }),
]);

const HerdrPaneGrid = {
  cols: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  rows: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 300 })),
};
const HerdrPaneId = Schema.NonEmptyString.check(Schema.isMaxLength(80));

export const HerdrPaneOpen = Schema.Struct({
  coreId: HerdrConversationTarget.fields.coreId,
  terminal: HerdrConversationTarget.fields.terminal,
  ...HerdrPaneGrid,
});
export const HerdrPaneInput = Schema.Union([
  Schema.Struct({
    streamId: HerdrPaneId,
    type: Schema.Literal("data"),
    data: Schema.String.check(Schema.isMaxLength(64 * 1024)),
    encoding: Schema.optional(Schema.Literal("binary")),
  }),
  Schema.Struct({ streamId: HerdrPaneId, type: Schema.Literal("resize"), ...HerdrPaneGrid }),
]);
export const HerdrPaneEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready"), streamId: HerdrPaneId, writable: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("output"), data: Schema.String }),
  Schema.Struct({ type: Schema.Literal("resize"), ...HerdrPaneGrid }),
  Schema.Struct({ type: Schema.Literal("closed") }),
]);

export class HerdrConnectError extends Schema.TaggedError<HerdrConnectError>()(
  "HerdrConnectError",
  {
    code: Schema.Literals([
      "unreachable",
      "invalid-reply",
      "unsupported",
      "timeout",
      "wrong-core",
      "unavailable",
      "read-only",
      "delivery-unknown",
    ]),
  },
) {
  override get message() {
    switch (this.code) {
      case "unreachable":
        return "The environment could not reach Herdr Core.";
      case "invalid-reply":
        return "Herdr Core returned an invalid response.";
      case "unsupported":
        return "Herdr Core does not support this operation.";
      case "timeout":
        return "Herdr Core did not respond in time.";
      case "wrong-core":
        return "The Herdr Core changed. Refresh the terminal list.";
      case "unavailable":
        return "This Herdr agent is unavailable.";
      case "read-only":
        return "This Herdr connection is read-only.";
      case "delivery-unknown":
        return "Herdr may have received the message. Check the conversation before sending again.";
    }
  }
}
