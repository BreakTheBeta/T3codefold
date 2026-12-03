import { supportsCodexRealtimeVoiceVersion } from "@t3tools/client-runtime/realtime-voice";
import { AuthOrchestrationOperateScope, type ServerProvider } from "@t3tools/contracts";
import type { VoiceTarget } from "@t3tools/client-runtime/realtime-voice/workspace";
import { useGT } from "gt-react-native";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { useEnvironmentScopeDenied } from "../../state/session";
import { isCodexVoiceActive, sameVoiceThread } from "./codexVoicePresentation";
import { useCodexVoiceView } from "./useCodexRealtimeVoice";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import {
  useVoiceWorkspaceControls,
  useVoiceWorkspaceSelector,
  VoiceWorkspacePanel,
} from "./VoiceWorkspaceProvider";

type CodexVoiceControlProps = VoiceTarget & {
  readonly providerStatus: ServerProvider | null;
  readonly connectionState: RemoteClientConnectionState;
};

function useCodexVoiceAvailability(props: CodexVoiceControlProps) {
  const targets = useVoiceWorkspaceSelector((state) => state.targets);
  const destination = targets.find((target) => sameVoiceThread(target, props));
  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const available =
    destination !== undefined &&
    (destination.companion ||
      supportsCodexRealtimeVoiceVersion(props.providerStatus?.version ?? ""));
  return {
    destination,
    canStart: available && !operateDenied && props.connectionState === "connected",
  };
}

export function CodexVoiceStartButton(props: CodexVoiceControlProps) {
  const gt = useGT();
  const { workspace } = useVoiceWorkspaceControls();
  const dictationBusy = useGlobalVoiceInput().isBusy;
  const status = useVoiceWorkspaceSelector((state) => state.voice.status);
  const callTarget = useVoiceWorkspaceSelector((state) => state.target);
  const { canStart, destination } = useCodexVoiceAvailability(props);
  if (!destination || isCodexVoiceActive(status)) return null;
  return (
    <ComposerActionButton
      accessibilityLabel={
        status === "error" && sameVoiceThread(callTarget, props)
          ? gt`Reconnect voice call`
          : gt`Call this thread`
      }
      icon="waveform"
      disabled={dictationBusy || !canStart}
      onPress={() => void workspace.start(destination)}
    />
  );
}

export function CodexVoiceInlineCall(props: CodexVoiceControlProps) {
  const { canStart } = useCodexVoiceAvailability(props);
  useCodexVoiceView(props, canStart);
  return <VoiceWorkspacePanel inlineFor={props} />;
}
