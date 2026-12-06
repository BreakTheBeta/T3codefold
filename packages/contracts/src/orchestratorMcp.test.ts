import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  OrchestratorMcpThreadImportInput,
  OrchestratorMcpCapabilitiesInput,
  OrchestratorMcpThreadListInput,
  OrchestratorMcpThreadReadInput,
  OrchestratorMcpThreadStartInput,
} from "./orchestratorMcp.ts";

const decodeCapabilitiesInput = Schema.decodeUnknownSync(OrchestratorMcpCapabilitiesInput);
const decodeThreadListInput = Schema.decodeUnknownSync(OrchestratorMcpThreadListInput);
const decodeThreadReadInput = Schema.decodeUnknownSync(OrchestratorMcpThreadReadInput);
const decodeThreadStartInput = Schema.decodeUnknownSync(OrchestratorMcpThreadStartInput);

describe("orchestrator MCP contracts", () => {
  it("preserves Unicode whitespace in thread import branch names", () => {
    const schema = Schema.Struct({
      branch: OrchestratorMcpThreadImportInput.fields.branch,
      bundle: OrchestratorMcpThreadImportInput.fields.bundle,
    });
    const request = {
      branch: "\u00a0topic\u00a0",
      bundle: {
        attachmentId: "bundle",
        branch: "\u00a0topic\u00a0",
        tip: "a".repeat(40),
        snapshot: "b".repeat(40),
      },
    };
    expect(Schema.encodeSync(schema)(request)).toEqual(request);
    expect(Schema.decodeSync(schema)(request)).toEqual(request);

    const unicodeWhitespaceOnly = { branch: "\u00a0" };
    expect(Schema.encodeSync(schema)(unicodeWhitespaceOnly)).toEqual(unicodeWhitespaceOnly);
    expect(Schema.decodeSync(schema)(unicodeWhitespaceOnly)).toEqual(unicodeWhitespaceOnly);
  });

  it("decodes fleet-routed requests and the t3_thread_start alias", () => {
    expect(
      decodeCapabilitiesInput({
        environmentId: "environment-b",
        search: "sonnet 4.6",
      }),
    ).toEqual({ environmentId: "environment-b", search: "sonnet 4.6" });
    expect(
      decodeThreadStartInput({
        environmentId: "environment-b",
        prompt: "Run the first loop iteration.",
        clientRequestId: "start-loop-1",
      }),
    ).toMatchObject({ environmentId: "environment-b", clientRequestId: "start-loop-1" });
    expect(
      decodeThreadReadInput({ environmentId: "environment-b", threadId: "thread-1" }).environmentId,
    ).toBe("environment-b");
    expect(decodeThreadListInput({}).environmentId).toBeUndefined();
  });
});
