import * as Schema from "effect/Schema";

const MaybeText = Schema.optional(Schema.NullOr(Schema.String));

export const HerdrCoreHello = Schema.Struct({
  generation: Schema.Literal(1),
  core: Schema.Struct({ id: Schema.NonEmptyString, name: Schema.String }),
  methods: Schema.Array(Schema.String),
  features: Schema.Array(Schema.String),
});

const HerdrCoreTerminal = Schema.Struct({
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
      }),
    ),
  }),
]);

export type HerdrConnectSnapshot = typeof HerdrConnectSnapshot.Type;

export class HerdrConnectError extends Schema.TaggedError<HerdrConnectError>()(
  "HerdrConnectError",
  { code: Schema.Literals(["unreachable", "invalid-reply", "unsupported", "timeout"]) },
) {
  override get message() {
    switch (this.code) {
      case "unreachable":
        return "The environment could not reach Herdr Core.";
      case "invalid-reply":
        return "Herdr Core returned an invalid response.";
      case "unsupported":
        return "Herdr Core does not support listing terminals.";
      case "timeout":
        return "Herdr Core did not respond in time.";
    }
  }
}
