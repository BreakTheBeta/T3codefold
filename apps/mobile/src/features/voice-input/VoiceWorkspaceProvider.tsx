import { m } from "../../i18n/messages";
import { useGT, useMessages } from "gt-react-native";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useCallback,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import * as SecureStore from "expo-secure-store";
import { Platform, View, ScrollView } from "react-native";
import { ControllerPressable as Pressable } from "../controller/ControllerPressable";
import { useControllerRegionId } from "../controller/ControllerRegion";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ComposerToolbarButton } from "../../components/ComposerToolbar";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import {
  VoiceWorkspace,
  voiceStartInput,
  BASIC_VOICE_NOTICE,
  type VoicePreferences,
  type VoiceTarget,
  type VoiceWorkspaceState,
} from "@t3tools/client-runtime/realtime-voice/workspace";
import { emptyVoiceFeed } from "@t3tools/client-runtime/realtime-voice/feed";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { realtimeVoiceEnvironment } from "../../state/realtime-voice";
import { useAtomCommand } from "../../state/use-atom-command";
import { useQuietThreadShell, useThreadShells, useServerConfigs } from "../../state/entities";
import { uuidv4 } from "../../lib/uuid";
import { voiceAudio } from "./voiceAudio";
import { createNativeVoiceMedia } from "./codexVoiceMedia";
import { mediaDevices } from "react-native-webrtc";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { useLiveCallAudioSession } from "./VoiceInputProvider";
import {
  codexVoicePanelPlacement,
  isCodexVoiceActive,
  sameVoiceThread,
} from "./codexVoicePresentation";
type VoiceAudioControls = {
  speaker: boolean;
  audioRoute: string;
  audioError: string | null;
  chooseAudioOutput(): Promise<void>;
  volumeUp(): void;
};
const VoiceContext = createContext<{ workspace: VoiceWorkspace; audio: VoiceAudioControls } | null>(
  null,
);
const emptyFeedAtom = Atom.make(AsyncResult.success(emptyVoiceFeed));
const preferenceKey = "fold.liveVoice.preferences";
function readPreferences(value: string): Partial<VoicePreferences> {
  try {
    const raw: unknown = JSON.parse(value);
    if (!raw || typeof raw !== "object") return {};
    return {
      voice: "voice" in raw && typeof raw.voice === "string" ? raw.voice : "",
      microphoneId:
        "microphoneId" in raw && typeof raw.microphoneId === "string" ? raw.microphoneId : "",
      outputMuted: "outputMuted" in raw && raw.outputMuted === true,
      shareContext: "shareContext" in raw && raw.shareContext === true,
    };
  } catch {
    return {};
  }
}
function unwrap<A, E>(result: AtomCommandResult<A, E>): A {
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}
export function useVoiceWorkspaceControls() {
  const value = useContext(VoiceContext);
  if (!value) throw new Error("Voice workspace is not mounted");
  return value;
}

export function useVoiceWorkspaceSelector<A>(select: (state: VoiceWorkspaceState) => A): A {
  const { workspace } = useVoiceWorkspaceControls();
  return useSyncExternalStore(workspace.subscribe, () => select(workspace.getSnapshot()));
}

export function VoiceWorkspaceProvider({ children }: { children: ReactNode }) {
  const gt = useGT();
  const [route, setRoute] = useState({ speaker: false, audioRoute: "Phone" });
  const [audioError, setAudioError] = useState<string | null>(null);
  // Dictation and a live call share the microphone; whichever started first keeps it.
  const {
    session: dictationSession,
    streamingSession,
    setLiveCallActive,
  } = useLiveCallAudioSession();
  const startCompanion = useAtomCommand(realtimeVoiceEnvironment.startCompanion, {
    reportFailure: false,
  });
  const stopCompanion = useAtomCommand(realtimeVoiceEnvironment.stopCompanion, {
    reportFailure: false,
  });
  const selectCompanion = useAtomCommand(realtimeVoiceEnvironment.selectCompanion, {
    reportFailure: false,
  });
  const listCompanion = useAtomCommand(realtimeVoiceEnvironment.listCompanion, {
    reportFailure: false,
  });
  const contextCompanion = useAtomCommand(realtimeVoiceEnvironment.contextCompanion, {
    reportFailure: false,
  });
  const start = useAtomCommand(realtimeVoiceEnvironment.startRealtimeVoice, {
    reportFailure: false,
  });
  const stop = useAtomCommand(realtimeVoiceEnvironment.stopRealtimeVoice, { reportFailure: false });
  const list = useAtomCommand(realtimeVoiceEnvironment.listRealtimeVoices, {
    reportFailure: false,
  });
  const context = useAtomCommand(realtimeVoiceEnvironment.appendRealtimeVoiceContext, {
    reportFailure: false,
  });
  const nativeMedia = useMemo(
    () => createNativeVoiceMedia((speaker, audioRoute) => setRoute({ speaker, audioRoute })),
    [],
  );
  const workspace = useMemo(
    () =>
      new VoiceWorkspace({
        createCallId: uuidv4,
        resolve: m,
        openMedia: (handlers, preferences) => {
          if (
            voiceInputBlocksSubmission(dictationSession.controller.currentState) ||
            (streamingSession !== null &&
              voiceInputBlocksSubmission(streamingSession.controller.currentState))
          ) {
            throw new Error("Finish dictation before starting a voice call.");
          }
          return nativeMedia(handlers, preferences);
        },
        startRemote: async (target, sdp, callId, voice) =>
          unwrap(
            await (target.companion
              ? startCompanion({
                  environmentId: target.environmentId,
                  input: { threadId: target.threadId, sdp, callId, ...(voice ? { voice } : {}) },
                })
              : start({
                  environmentId: target.environmentId,
                  input: voiceStartInput(target, sdp, callId, voice),
                })),
          ).sdp,
        switchRemote: async (_current, target, callId) => {
          unwrap(
            await selectCompanion({
              environmentId: target.environmentId,
              input: { threadId: target.threadId, callId },
            }),
          );
        },
        stopRemote: async (target, callId) => {
          if (target.companion && callId) {
            unwrap(
              await stopCompanion({
                environmentId: target.environmentId,
                input: { threadId: target.threadId, callId },
              }),
            );
            return;
          }
          unwrap(
            await stop({
              environmentId: target.environmentId,
              input: { threadId: target.threadId },
            }),
          );
        },
        listVoices: async (target) =>
          unwrap(
            await (target.companion ? listCompanion : list)({
              environmentId: target.environmentId,
              input: { threadId: target.threadId },
            }),
          ),
        appendContext: async (target, callId, text) => {
          unwrap(
            await (target.companion ? contextCompanion : context)({
              environmentId: target.environmentId,
              input: { threadId: target.threadId, callId, text },
            }),
          );
        },
        savePreferences: (preferences) => {
          void SecureStore.setItemAsync(preferenceKey, JSON.stringify(preferences)).catch(() => {});
        },
      }),
    [
      dictationSession,
      streamingSession,
      nativeMedia,
      start,
      stop,
      list,
      context,
      startCompanion,
      stopCompanion,
      selectCompanion,
      listCompanion,
      contextCompanion,
    ],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores voice preferences from SecureStore on mount
  useEffect(() => {
    let mounted = true;
    void SecureStore.getItemAsync(preferenceKey)
      .then((value) => {
        if (!mounted || !value) return;
        try {
          workspace.restorePreferences(readPreferences(value));
        } catch {
          /* Ignore malformed preferences. */
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [workspace]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native call audio events while mounted
  useEffect(() => {
    const end = voiceAudio.addListener("endCall", () => {
      void workspace.stop();
    });
    const route = voiceAudio.addListener("audioRoute", (value) =>
      setRoute({ speaker: value.speaker, audioRoute: value.name }),
    );
    const mute = voiceAudio.addListener("systemMute", ({ muted }) => workspace.setMuted(muted));
    return () => {
      end.remove();
      route.remove();
      mute.remove();
    };
  }, [workspace]);
  useHardwareKeyboardCommand(
    "voiceToggle",
    useCallback(() => {
      const state = workspace.getSnapshot();
      if (state.voice.status === "idle" || state.voice.status === "error") void workspace.start();
      else void workspace.stop();
    }, [workspace]),
  );
  useHardwareKeyboardCommand(
    "voiceMute",
    useCallback(() => workspace.toggleMuted(), [workspace]),
  );
  useHardwareKeyboardCommand(
    "voiceOutputMute",
    useCallback(() => {
      void workspace.setPreferences({
        outputMuted: !workspace.getSnapshot().preferences.outputMuted,
      });
    }, [workspace]),
  );
  const callActive = useSyncExternalStore(workspace.subscribe, () =>
    isCodexVoiceActive(workspace.getSnapshot().voice.status),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the live call into the native audio session owner
  useEffect(() => {
    setLiveCallActive(callActive);
  }, [setLiveCallActive, callActive]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the native live-call flag on unmount
  useEffect(() => () => setLiveCallActive(false), [setLiveCallActive]);
  const shells = useThreadShells();
  const configs = useServerConfigs();
  const targets = useMemo(
    () =>
      shells
        .filter(
          (shell) =>
            !shell.archivedAt &&
            !shell.deletedAt &&
            configs
              .get(shell.environmentId)
              ?.providers.some(
                (provider) =>
                  provider.driver === "codex" &&
                  (configs.get(shell.environmentId)?.environment.capabilities.voiceCompanion ===
                  true
                    ? provider.enabled &&
                      provider.installed &&
                      provider.auth.status === "authenticated" &&
                      provider.auth.type === "chatgpt"
                    : provider.instanceId === shell.providerInstanceId),
              ),
        )
        .map((shell) => ({
          environmentId: shell.environmentId,
          threadId: shell.id,
          title: shell.title,
          companion:
            configs.get(shell.environmentId)?.environment.capabilities.voiceCompanion === true,
          enhancedVoice:
            configs.get(shell.environmentId)?.environment.capabilities.realtimeVoiceControls ===
            true,
        })),
    [shells, configs],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds available thread targets into the voice workspace controller
  useEffect(() => workspace.setTargets(targets), [workspace, targets]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the live voice call when the provider unmounts
  useEffect(
    () => () => {
      void workspace.stop();
    },
    [workspace],
  );
  const audio = useMemo(
    () => ({
      ...route,
      audioError,
      chooseAudioOutput: async () => {
        try {
          if (Platform.OS === "android") await voiceAudio.chooseEndpoint();
          else {
            await voiceAudio.setSpeaker(!route.speaker);
            setRoute({
              speaker: !route.speaker,
              audioRoute: !route.speaker ? "Speaker" : "Phone / headset",
            });
          }
          setAudioError(null);
        } catch (error) {
          setAudioError(
            error instanceof Error ? error.message : gt`Could not change audio output.`,
          );
        }
      },
      volumeUp: () => voiceAudio.volumeUp(),
    }),
    [route, audioError, gt],
  );
  const value = useMemo(() => ({ workspace, audio }), [workspace, audio]);
  return (
    <VoiceContext value={value}>
      <VoiceCallEvents workspace={workspace} callActive={callActive} />
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    </VoiceContext>
  );
}
function VoiceCallEvents({
  workspace,
  callActive,
}: {
  readonly workspace: VoiceWorkspace;
  readonly callActive: boolean;
}) {
  const subscriptionCallId = useSyncExternalStore(
    workspace.subscribe,
    () => workspace.getSnapshot().callId,
  );
  const callTarget = useSyncExternalStore(
    workspace.subscribe,
    () => workspace.getSnapshot().callTarget,
  );
  const hasVoiceEvents = useSyncExternalStore(workspace.subscribe, () => workspace.hasVoiceEvents);
  const subscription = useAtomValue(
    callTarget && callActive && hasVoiceEvents
      ? callTarget.companion
        ? realtimeVoiceEnvironment.companionEvents({
            environmentId: callTarget.environmentId,
            input: { threadId: callTarget.threadId, callId: subscriptionCallId },
          })
        : realtimeVoiceEnvironment.realtimeVoiceEvents({
            environmentId: callTarget.environmentId,
            input: { threadId: callTarget.threadId },
          })
      : emptyFeedAtom,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards server voice events and failures into the voice workspace controller
  useEffect(() => {
    if (AsyncResult.isFailure(subscription)) {
      void workspace.receiveSubscriptionFailure(subscriptionCallId);
    } else if (AsyncResult.isSuccess(subscription)) {
      workspace.receiveFeed(subscription.value);
    }
  }, [workspace, subscription, subscriptionCallId]);
  return null;
}

type VoiceIcon = ComponentProps<typeof SymbolView>["name"];

function VoiceChoiceChip({
  label,
  selected = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      onActivate={onPress}
      className={cn(
        "min-h-10 justify-center rounded-full border px-4 active:opacity-70",
        selected ? "border-primary bg-primary" : "border-border-subtle bg-subtle",
      )}
    >
      <Text
        className={cn(
          "text-sm font-t3-medium",
          selected ? "text-primary-foreground" : "text-foreground",
        )}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function VoiceSettingsRow({
  icon,
  label,
  value,
  disabled,
  onPress,
}: {
  icon: VoiceIcon;
  label: string;
  value?: string;
  disabled?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={cn(
        "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle",
        disabled && "opacity-45",
      )}
      disabled={disabled}
      onPress={onPress}
      onActivate={onPress}
    >
      <View className="size-9 items-center justify-center rounded-full bg-subtle">
        <SymbolView name={icon} size={18} tintColorClassName="accent-icon" type="monochrome" />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-t3-medium text-foreground">{label}</Text>
        {value ? (
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            {value}
          </Text>
        ) : null}
      </View>
      <SymbolView
        name="chevron.right"
        size={15}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

function VoiceSwitchRow({
  icon,
  label,
  subtitle,
  disabled,
  value,
  onValueChange,
}: {
  icon: VoiceIcon;
  label: string;
  subtitle?: string;
  disabled?: boolean;
  value: boolean;
  onValueChange(value: boolean): void;
}) {
  return (
    <View
      className={cn("min-h-14 flex-row items-center gap-3 px-4 py-3", disabled && "opacity-45")}
    >
      <View className="size-9 items-center justify-center rounded-full bg-subtle">
        <SymbolView name={icon} size={18} tintColorClassName="accent-icon" type="monochrome" />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-t3-medium text-foreground">{label}</Text>
        {subtitle ? <Text className="text-sm text-foreground-muted">{subtitle}</Text> : null}
      </View>
      <ThemedSwitch
        accessibilityLabel={label}
        disabled={disabled}
        value={value}
        onValueChange={onValueChange}
      />
    </View>
  );
}

function VoiceSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <Text className="px-2 text-sm font-t3-medium text-foreground-muted">{title}</Text>
      <View className="overflow-hidden rounded-[22px] border border-border bg-card">
        {children}
      </View>
    </View>
  );
}

export function VoiceSettings() {
  const gt = useGT();
  const messages = useMessages();
  const { workspace, audio } = useVoiceWorkspaceControls();
  const preferences = useVoiceWorkspaceSelector((state) => state.preferences);
  const voices = useVoiceWorkspaceSelector((state) => state.voices);
  const enhanced = useVoiceWorkspaceSelector(() => workspace.supportsVoiceControls());
  const [microphones, setMicrophones] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const refresh = async () => {
    if (enhanced) await workspace.loadVoices();
    try {
      const devices = await mediaDevices.enumerateDevices();
      if (Array.isArray(devices))
        setMicrophones(
          devices
            .filter((device) => device.kind === "audioinput")
            .map((device) => ({
              deviceId: String(device.deviceId),
              label: String(device.label || "Microphone"),
            })),
        );
      setDeviceError(null);
    } catch {
      setDeviceError(gt`Could not list microphones. Check microphone access in system settings.`);
    }
  };
  return (
    <View className="gap-4 py-3">
      {deviceError || audio.audioError ? (
        <View className="rounded-2xl border border-danger-border bg-danger px-4 py-3">
          <Text className="text-sm text-danger-foreground">{deviceError ?? audio.audioError}</Text>
        </View>
      ) : null}
      {!enhanced ? (
        <Text className="px-2 text-sm leading-normal text-foreground-muted">
          {messages(BASIC_VOICE_NOTICE)}
        </Text>
      ) : null}

      <VoiceSection title={gt`Voice and microphone`}>
        <VoiceSettingsRow
          icon="waveform"
          label={gt`Refresh voice devices`}
          value={enhanced ? gt`Voices and microphones` : gt`Microphones`}
          onPress={() => void refresh()}
        />
        {enhanced ? (
          <View className="gap-2 border-t border-border px-4 py-3">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Speaking voice`}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="gap-2"
            >
              <VoiceChoiceChip
                label={gt`Provider default`}
                selected={!preferences.voice}
                onPress={() => void workspace.setPreferences({ voice: "" })}
              />
              {voices.map((voice) => (
                <VoiceChoiceChip
                  key={voice}
                  label={voice}
                  selected={preferences.voice === voice}
                  onPress={() => void workspace.setPreferences({ voice })}
                />
              ))}
            </ScrollView>
            <Text className="text-xs text-foreground-muted">
              {gt`Changes apply to the next call.`}
            </Text>
          </View>
        ) : null}
        <View className="gap-2 border-t border-border px-4 py-3">
          <Text className="text-sm font-t3-medium text-foreground">{gt`Microphone`}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2"
          >
            <VoiceChoiceChip
              label={gt`System default`}
              selected={!preferences.microphoneId}
              onPress={() => void workspace.setPreferences({ microphoneId: "" })}
            />
            {microphones
              .filter((device) => device.deviceId)
              .map((device) => (
                <VoiceChoiceChip
                  key={device.deviceId}
                  label={device.label}
                  selected={preferences.microphoneId === device.deviceId}
                  onPress={() => void workspace.setPreferences({ microphoneId: device.deviceId })}
                />
              ))}
          </ScrollView>
        </View>
      </VoiceSection>

      <VoiceSection title={gt`Call audio`}>
        <VoiceSettingsRow
          icon={audio.speaker ? "speaker.wave.2.fill" : "iphone"}
          label={gt`Audio output`}
          value={audio.audioRoute}
          onPress={() => void audio.chooseAudioOutput()}
        />
        {Platform.OS === "android" ? (
          <View className="border-t border-border">
            <VoiceSettingsRow
              icon="plus"
              label={gt`Increase call volume`}
              onPress={() => audio.volumeUp()}
            />
          </View>
        ) : null}
        <View className="border-t border-border">
          <VoiceSwitchRow
            icon="speaker.wave.2.fill"
            label={gt`Mute speaker`}
            value={preferences.outputMuted}
            onValueChange={(outputMuted) => void workspace.setPreferences({ outputMuted })}
          />
        </View>
      </VoiceSection>

      <VoiceSection title={gt`Context`}>
        <VoiceSwitchRow
          icon="eye"
          label={gt`Share what I’m viewing`}
          subtitle={gt`Files, diffs and questions only`}
          disabled={!enhanced}
          value={enhanced && preferences.shareContext}
          onValueChange={(shareContext) => void workspace.setPreferences({ shareContext })}
        />
      </VoiceSection>
    </View>
  );
}
type VoicePanelProps = {
  readonly inlineFor?: Pick<VoiceTarget, "environmentId" | "threadId">;
};

export function VoiceWorkspacePanel(props: VoicePanelProps) {
  const context = useContext(VoiceContext);
  return context ? <VoicePanelPlacement {...props} /> : null;
}

function VoicePanelPlacement({ inlineFor }: VoicePanelProps) {
  const placement = useVoiceWorkspaceSelector(codexVoicePanelPlacement);
  const isInlineView = useVoiceWorkspaceSelector((state) =>
    inlineFor ? sameVoiceThread(inlineFor, state.view) : false,
  );
  if (inlineFor ? placement !== "inline" || !isInlineView : placement !== "workspace") return null;
  return <VoicePanel inline={inlineFor !== undefined} />;
}

function VoicePanel({ inline }: { readonly inline: boolean }) {
  const gt = useGT();
  const regionId = useControllerRegionId("navigation", "voice-call");
  const { workspace } = useVoiceWorkspaceControls();
  const voice = useVoiceWorkspaceSelector((state) => state.voice);
  const target = useVoiceWorkspaceSelector((state) => state.target);
  const notice = useVoiceWorkspaceSelector((state) => state.notice);
  const outputMuted = useVoiceWorkspaceSelector((state) => state.preferences.outputMuted);
  const [expanded, setExpanded] = useState(false);
  const insets = useSafeAreaInsets();
  const shell = useQuietThreadShell(inline ? null : target);
  const active = isCodexVoiceActive(voice.status);
  const status =
    voice.status === "connecting"
      ? gt`Connecting…`
      : voice.status === "reconnecting"
        ? gt`Reconnecting…`
        : voice.status === "playback-blocked"
          ? gt`Playback blocked`
          : voice.status === "live"
            ? voice.muted
              ? gt`Mic muted`
              : gt`Live with Codex`
            : gt`Call ended`;

  return (
    <View
      nativeID={inline ? undefined : regionId}
      collapsable={false}
      accessibilityLabel={gt`Codex voice`}
      className={cn(
        "overflow-hidden border border-border bg-card",
        inline ? "mb-2 rounded-[20px]" : "rounded-[24px] shadow-xl shadow-adaptive-black-a10-a25",
      )}
      style={
        inline
          ? { maxHeight: 280 }
          : {
              marginLeft: Math.max(insets.left, 12),
              marginRight: Math.max(insets.right, 12),
              marginBottom: Math.max(insets.bottom, 12),
              maxHeight: "55%",
            }
      }
    >
      <View
        className={cn(
          "flex-row items-center gap-1.5 px-2",
          inline ? "min-h-12" : "min-h-[72px] py-2",
        )}
      >
        <Pressable
          accessibilityLabel={
            expanded ? gt`Collapse live voice controls` : gt`Expand live voice controls`
          }
          accessibilityValue={{ text: status }}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 rounded-2xl px-1 active:bg-subtle"
          onPress={() => setExpanded(!expanded)}
          onActivate={() => setExpanded(!expanded)}
        >
          <View
            className={cn(
              "items-center justify-center rounded-full",
              inline ? "size-7 bg-primary/12" : "size-10 bg-primary",
            )}
          >
            <SymbolView
              name="waveform"
              size={inline ? 15 : 20}
              tintColorClassName={inline ? "accent-primary" : "accent-primary-foreground"}
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1">
            <Text
              accessibilityLiveRegion="polite"
              className={cn(
                "text-xs font-t3-medium",
                inline ? "text-foreground" : "text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {status}
            </Text>
            {!inline ? (
              <>
                <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
                  {target?.title ?? gt`Live voice`}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {gt`Agent ${{ status: shell?.runtime?.status ?? "idle" }}`}
                  {shell?.hasPendingUserInput ? gt` · needs input` : ""}
                </Text>
              </>
            ) : null}
          </View>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
        {active ? (
          <View className="flex-row items-center">
            <ComposerToolbarButton
              accessibilityLabel={voice.muted ? gt`Unmute microphone` : gt`Mute microphone`}
              active={voice.muted}
              disabled={voice.status === "connecting"}
              icon={voice.muted ? "mic.slash" : "mic"}
              onPress={() => workspace.toggleMuted()}
              showChevron={false}
            />
            <ComposerToolbarButton
              accessibilityLabel={
                voice.status === "playback-blocked"
                  ? gt`Resume audio`
                  : outputMuted
                    ? gt`Unmute speaker`
                    : gt`Mute speaker`
              }
              active={outputMuted}
              disabled={voice.status === "connecting"}
              icon={voice.status === "playback-blocked" ? "play" : "speaker.wave.2.fill"}
              onPress={() => {
                if (voice.status === "playback-blocked") {
                  void workspace.resumeAudio();
                } else {
                  void workspace.setPreferences({ outputMuted: !outputMuted });
                }
              }}
              showChevron={false}
            />
            <ComposerToolbarButton
              accessibilityLabel={gt`End voice call`}
              icon="phone.down.fill"
              onPress={() => void workspace.stop()}
              showChevron={false}
              variant="danger"
            />
          </View>
        ) : (
          <ComposerToolbarButton
            accessibilityLabel={gt`Close voice panel`}
            icon="xmark"
            onPress={() => workspace.dismiss()}
            showChevron={false}
          />
        )}
      </View>
      {notice || voice.error ? (
        <View className="border-t border-border px-3 py-2">
          <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
            {notice ?? voice.error}
          </Text>
        </View>
      ) : null}
      {expanded ? <VoicePanelDetails /> : null}
    </View>
  );
}

function VoicePanelDetails() {
  const gt = useGT();
  const messages = useMessages();
  const { workspace } = useVoiceWorkspaceControls();
  const targets = useVoiceWorkspaceSelector((state) => state.targets);
  const target = useVoiceWorkspaceSelector((state) => state.target);
  const view = useVoiceWorkspaceSelector((state) => state.view);
  const hasVoiceEvents = useVoiceWorkspaceSelector(() => workspace.hasVoiceEvents);
  return (
    <ScrollView className="border-t border-border px-3" showsVerticalScrollIndicator={false}>
      <VoiceSettings />
      <VoiceSection title={gt`Voice task`}>
        <View className="gap-2 px-4 py-3">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2"
          >
            {targets.map((item) => (
              <VoiceChoiceChip
                key={`${item.environmentId}:${item.threadId}`}
                label={item.title}
                selected={
                  item.environmentId === target?.environmentId && item.threadId === target?.threadId
                }
                onPress={() => void workspace.start(item)}
              />
            ))}
          </ScrollView>
          {view ? (
            <VoiceSettingsRow
              icon="arrow.right.circle"
              label={gt`Switch to viewed task`}
              value={
                target?.companion && target.environmentId === view.environmentId
                  ? gt`Keeps this call connected`
                  : gt`Reconnects this call`
              }
              onPress={() => {
                void workspace.start(view);
              }}
            />
          ) : null}
        </View>
      </VoiceSection>
      <VoiceTranscript />
      <Text className="px-2 pb-3 pt-4 text-xs leading-normal text-foreground-muted">
        {hasVoiceEvents
          ? gt`Say ‘end voice call’ or ‘switch voice to [thread title]’.`
          : messages(BASIC_VOICE_NOTICE)}
      </Text>
    </ScrollView>
  );
}

function VoiceTranscript() {
  const gt = useGT();
  const visible = useVoiceWorkspaceSelector(
    ({ feed }) =>
      feed.transcripts.length > 0 || Boolean(feed.partial.user || feed.partial.assistant),
  );
  if (!visible) return null;
  return (
    <View className="pt-4">
      <VoiceSection title={gt`Transcript`}>
        <View className="gap-3 px-4 py-3">
          <VoiceTranscriptLines />
          <VoiceTranscriptPartial />
        </View>
      </VoiceSection>
    </View>
  );
}

function VoiceTranscriptLines() {
  const gt = useGT();
  const transcripts = useVoiceWorkspaceSelector(({ feed }) => feed.transcripts);
  return transcripts.map((entry) => (
    <View key={entry.id} className="gap-0.5">
      <Text className="text-xs font-t3-medium uppercase tracking-wide text-foreground-muted">
        {entry.role === "user" ? gt`You` : "Codex"}
      </Text>
      <Text className="text-sm leading-normal text-foreground">{entry.text}</Text>
    </View>
  ));
}

function VoiceTranscriptPartial() {
  const text = useVoiceWorkspaceSelector(({ feed }) => feed.partial.user || feed.partial.assistant);
  return text ? (
    <Text className="text-sm italic leading-normal text-foreground-muted">{text}</Text>
  ) : null;
}

export function useVoiceViewContext(source: string, text: string | null) {
  const workspace = useContext(VoiceContext)?.workspace;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shares this view context with the live voice call while mounted
  useEffect(() => {
    workspace?.setContext(source, text);
    return () => workspace?.setContext(source, null);
  }, [workspace, source, text]);
}
