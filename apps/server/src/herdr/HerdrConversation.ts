// oxlint-disable effecttsgo/node-builtin-import -- Read a bounded suffix of a local provider log.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { HerdrConversation } from "@t3tools/contracts";
import {
  appendTranscript,
  isSessionId,
  type TranscriptProvider,
} from "@t3tools/shared/herdrTranscript";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const READ_CHUNK_BYTES = 256 * 1024;
const MAX_TRANSCRIPT_BYTES = 4 * READ_CHUNK_BYTES;
const MAX_MESSAGES = 100;
const UNAVAILABLE = { status: "unavailable" } as const;

export const makeReadHerdrConversation = Effect.gen(function* () {
  const codexHome = yield* Config.option(Config.String("CODEX_HOME"));
  const claudeHome = yield* Config.option(Config.String("CLAUDE_CONFIG_DIR"));
  const home = NodeOS.homedir();
  const roots = {
    codex: NodePath.join(
      Option.getOrElse(codexHome, () => NodePath.join(home, ".codex")),
      "sessions",
    ),
    claude: NodePath.join(
      Option.getOrElse(claudeHome, () => NodePath.join(home, ".claude")),
      "projects",
    ),
  };
  return Effect.fn("HerdrConnect.readConversation")(
    (provider: TranscriptProvider, sessionId: string | undefined) =>
      Effect.promise(async (): Promise<typeof HerdrConversation.Type> => {
        if (!isSessionId(sessionId)) return UNAVAILABLE;
        try {
          const root = await NodeFSP.realpath(roots[provider]);
          const pattern =
            provider === "codex" ? `*/*/*/rollout-*-${sessionId}.jsonl` : `*/${sessionId}.jsonl`;
          let latest: { path: string; time: number } | undefined;
          for await (const entry of NodeFSP.glob(pattern, { cwd: root })) {
            const path = NodePath.join(root, entry);
            if ((await NodeFSP.realpath(path)) !== path) continue;
            const stat = await NodeFSP.stat(path);
            if (stat.isFile() && (!latest || stat.mtimeMs > latest.time)) {
              latest = { path, time: stat.mtimeMs };
            }
          }
          if (!latest) return UNAVAILABLE;
          const handle = await NodeFSP.open(latest.path, "r");
          try {
            const { size } = await handle.stat();
            const length = Math.min(size, MAX_TRANSCRIPT_BYTES);
            const buffer = Buffer.alloc(length);
            let offset = length;
            for (;;) {
              const previousOffset = offset;
              offset = Math.max(0, offset - READ_CHUNK_BYTES);
              const from = size - length + offset;
              const requested = previousOffset - offset;
              const { bytesRead } = await handle.read(buffer, offset, requested, from);
              if (bytesRead !== requested) return UNAVAILABLE;

              const recent = buffer.subarray(offset);
              const start = from === 0 ? 0 : recent.indexOf(10) + 1 || recent.length;
              let position = from + start;
              const records = recent
                .subarray(start)
                .toString("utf8")
                .split("\n")
                .flatMap((line) => {
                  const linePosition = position;
                  position += Buffer.byteLength(line) + 1;
                  if (!line) return [];
                  try {
                    return [{ line: linePosition, value: JSON.parse(line) as unknown }];
                  } catch {
                    return [];
                  }
                });
              const messages = appendTranscript([], sessionId, provider, records).flatMap(
                (item) => {
                  if (item.role !== "user" && item.role !== "assistant") return [];
                  const text = item.parts
                    .map((part) => (part.kind === "text" ? part.text : (part.name ?? "")))
                    .filter(Boolean)
                    .join("\n");
                  return text ? [{ id: item.id, role: item.role, text }] : [];
                },
              );
              if (offset === 0 || messages.length >= MAX_MESSAGES) {
                return {
                  status: "available",
                  messages: messages.slice(-MAX_MESSAGES),
                  truncated: from > 0 || messages.length > MAX_MESSAGES,
                };
              }
            }
          } finally {
            await handle.close();
          }
        } catch {
          return UNAVAILABLE;
        }
      }),
  );
});
