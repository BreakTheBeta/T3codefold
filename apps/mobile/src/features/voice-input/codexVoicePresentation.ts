import type {
  VoiceTarget,
  VoiceWorkspaceState,
} from "@t3tools/client-runtime/realtime-voice/workspace";

type VoiceThread = Pick<VoiceTarget, "environmentId" | "threadId">;

export function sameVoiceThread(a: VoiceThread | null, b: VoiceThread | null) {
  return (
    a !== null && b !== null && a.environmentId === b.environmentId && a.threadId === b.threadId
  );
}

export function isCodexVoiceActive(status: VoiceWorkspaceState["voice"]["status"]) {
  return status !== "idle" && status !== "error";
}

export function codexVoicePanelPlacement(
  state: Pick<VoiceWorkspaceState, "voice" | "target" | "view" | "feed" | "notice">,
) {
  const { voice, target, view, feed, notice } = state;
  if (
    !isCodexVoiceActive(voice.status) &&
    !notice &&
    !voice.error &&
    feed.transcripts.length === 0 &&
    !feed.partial.user &&
    !feed.partial.assistant
  ) {
    return null;
  }
  return sameVoiceThread(target, view) ? "inline" : "workspace";
}
