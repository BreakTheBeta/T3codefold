import { useFocusEffect } from "@react-navigation/native";
import { useCallback } from "react";
import type { VoiceTarget } from "@t3tools/client-runtime/realtime-voice/workspace";
import { useVoiceWorkspaceControls } from "./VoiceWorkspaceProvider";

export function useCodexVoiceView(input: VoiceTarget, enabled: boolean) {
  const { workspace } = useVoiceWorkspaceControls();
  const { environmentId, threadId, title } = input;
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      const view = { environmentId, threadId, title };
      workspace.setView(view);
      return () => {
        if (workspace.getSnapshot().view === view) workspace.setView(null);
      };
    }, [workspace, environmentId, threadId, title, enabled]),
  );
}
