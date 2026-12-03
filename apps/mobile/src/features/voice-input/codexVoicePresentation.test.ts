import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { emptyVoiceFeed } from "@t3tools/client-runtime/realtime-voice/feed";
import { expect, it } from "vite-plus/test";
import { codexVoicePanelPlacement } from "./codexVoicePresentation";

it("places the call only inside its focused thread and keeps it reachable elsewhere", () => {
  const target = {
    environmentId: EnvironmentId.make("host"),
    threadId: ThreadId.make("thread"),
    title: "Task",
  };
  const state = {
    target,
    view: target,
    voice: { status: "playback-blocked" as const, muted: false, error: null },
    feed: emptyVoiceFeed,
    notice: null,
  };

  expect(codexVoicePanelPlacement(state)).toBe("inline");
  expect(codexVoicePanelPlacement({ ...state, view: null })).toBe("workspace");
  expect(
    codexVoicePanelPlacement({
      ...state,
      view: { ...target, environmentId: EnvironmentId.make("other-host") },
    }),
  ).toBe("workspace");
  const ended = { ...state, voice: { ...state.voice, status: "idle" as const } };
  expect(codexVoicePanelPlacement(ended)).toBeNull();
  expect(
    codexVoicePanelPlacement({
      ...ended,
      feed: { ...emptyVoiceFeed, partial: { user: "Hello", assistant: "" } },
    }),
  ).toBe("inline");
});
