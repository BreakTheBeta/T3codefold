import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, HerdrConnectSnapshot, HerdrConversation } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { Atom } from "effect/reactivity";
import { useCallback, useContext, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { BackHandler, Linking, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  useComposerBottomInset,
  useComposerChrome,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { ComposerActionButton } from "../../components/ComposerToolbar";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import { CopyTextButton } from "../threads/CopyTextButton";
import { ReadOnlyComposerBar } from "../threads/ReadOnlyComposerBar";
import { ThreadCanvasBackdrop } from "../threads/ThreadCanvasBackdrop";
import { useThreadMarkdownStyles } from "../threads/threadMarkdownStyles";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

type Terminal = Extract<HerdrConnectSnapshot, { status: "connected" }>["terminals"][number];
type Message = Extract<typeof HerdrConversation.Type, { status: "available" }>["messages"][number];
const EMPTY_MESSAGES: readonly Message[] = [];
type DeliveryState = "sending" | "unconfirmed";
const deliveryAtom = Atom.make<ReadonlyMap<string, DeliveryState>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:herdr-prompt-delivery"),
);

function openMessageLink(href: string) {
  if (/^https?:\/\//i.test(href)) void Linking.openURL(href).catch(() => undefined);
}

function HerdrMessageRow({ item }: LegendListRenderItemProps<Message>) {
  const m = useMessages();
  const styles = useThreadMarkdownStyles();
  const user = item.role === "user";
  return (
    <View className={user ? "mb-2 items-end" : "mb-5 px-1"}>
      <View
        className={
          user ? "max-w-[85%] min-w-0 rounded-[20px] bg-user-bubble px-3.5 py-2.5" : undefined
        }
      >
        <SelectableMarkdownText
          markdown={item.text}
          textStyle={styles[item.role].nativeTextStyle}
          preserveSoftBreaks={user}
          onLinkPress={openMessageLink}
        />
      </View>
      {!user ? (
        <View className="mt-1 flex-row">
          <CopyTextButton accessibilityLabel={m(msg("Copy message"))} text={item.text} />
        </View>
      ) : null}
    </View>
  );
}

const renderMessage = (props: LegendListRenderItemProps<Message>) => <HerdrMessageRow {...props} />;

export function HerdrConversationScreen({
  environmentId,
  coreId,
  terminal,
  onRefreshTerminal,
  onBack,
  onOpenPane,
}: {
  readonly environmentId: EnvironmentId;
  readonly coreId: string;
  readonly terminal: Terminal;
  readonly onRefreshTerminal: () => void;
  readonly onBack: () => void;
  readonly onOpenPane: () => void;
}) {
  const m = useMessages();
  const bottomInset = useComposerBottomInset();
  const chrome = useComposerChrome();
  const textStyle = useComposerTextStyle(useComposerTextRole());
  const allowed = useAtomValue(serverEnvironment.herdrConnectSend.permissionAtom(environmentId));
  const input = terminal.session
    ? { coreId, terminal: terminal.address, session: terminal.session }
    : null;
  const query = useEnvironmentQuery(
    input ? serverEnvironment.herdrConnectConversation({ environmentId, input }) : null,
  );
  const send = useAtomCommand(serverEnvironment.herdrConnectSend, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const registry = useContext(RegistryContext);
  const deliveryKey = JSON.stringify([environmentId, coreId, terminal.address, terminal.session]);
  const delivery = useAtomValue(deliveryAtom).get(deliveryKey);
  const sending = delivery === "sending";
  const unconfirmed = delivery === "unconfirmed";
  const setDelivery = (state: DeliveryState | undefined) => {
    const next = new Map(registry.get(deliveryAtom));
    if (state) next.set(deliveryKey, state);
    else next.delete(deliveryKey);
    registry.set(deliveryAtom, next);
  };
  const conversation = query.data?.status === "available" ? query.data : null;
  const canSend = allowed && terminal.canSend && conversation && !query.error;
  const messages = conversation?.messages ?? EMPTY_MESSAGES;
  const refresh = () => {
    onRefreshTerminal();
    query.refresh();
  };
  const sendPrompt = async () => {
    const text = draft.trim();
    if (!input || !canSend || registry.get(deliveryAtom).has(deliveryKey) || !text) return;
    setDelivery("sending");
    setError(null);
    const result = await send({
      environmentId,
      input: { ...input, text },
    });
    let state: DeliveryState | undefined;
    if (result._tag === "Success") {
      setDraft("");
    } else {
      const failure = squashAtomCommandFailure(result);
      if (
        isAtomCommandOutcomeUnknown(result) ||
        (typeof failure === "object" &&
          failure !== null &&
          "code" in failure &&
          failure.code === "delivery-unknown")
      ) {
        state = "unconfirmed";
      } else {
        setError(
          failure instanceof Error ? failure.message : m(msg("Could not send the message.")),
        );
      }
    }
    setDelivery(state);
    refresh();
  };

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );
  const subtitle = [terminal.group, terminal.provider].filter(Boolean).join(" · ");

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={terminal.name}
        subtitle={subtitle || undefined}
        onBack={onBack}
        hideBottomBorder
        actions={[
          { accessibilityLabel: m(msg("Terminal")), icon: "terminal", onPress: onOpenPane },
          {
            accessibilityLabel: m(msg("Refresh")),
            icon: "arrow.clockwise",
            loading: query.isPending,
            onPress: refresh,
          },
        ]}
      />
      <ScreenContent surface="canvas">
        <View pointerEvents="none" className="absolute inset-0 overflow-hidden bg-thread-canvas">
          <ThreadCanvasBackdrop />
        </View>
        <KeyboardAvoidingView behavior="padding" className="flex-1">
          <LegendList
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            initialScrollAtEnd
            contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 8 }}
            keyboardShouldPersistTaps="handled"
            maintainScrollAtEnd
            ListHeaderComponent={
              conversation?.truncated ? (
                <Text className="py-2 text-xs text-foreground-muted">
                  {m(msg("Only recent messages are shown."))}
                </Text>
              ) : undefined
            }
            ListEmptyComponent={
              <Text className="py-4 text-foreground-muted">
                {query.error ??
                  (!input || query.data?.status === "unavailable"
                    ? m(msg("No conversation is linked to this terminal."))
                    : query.data?.status === "available"
                      ? conversation?.truncated
                        ? null
                        : m(msg("No messages yet."))
                      : m(msg("Loading conversation…")))}
              </Text>
            }
          />
          <View
            className="w-full max-w-[760px] self-center gap-2 px-4 pt-2"
            style={{ paddingBottom: bottomInset + COMPOSER_BOTTOM_GUTTER }}
          >
            {messages.length > 0 && query.error ? (
              <Text accessibilityRole="alert" className="text-danger">
                {query.error}
              </Text>
            ) : null}
            {error ? (
              <Text accessibilityRole="alert" className="text-danger">
                {error}
              </Text>
            ) : null}
            {unconfirmed ? (
              <View className="gap-2">
                <Text accessibilityRole="alert">
                  {m(
                    msg(
                      "Herdr may have received the message. Refresh the conversation and check before sending again.",
                    ),
                  )}
                </Text>
                <Button
                  label={m(msg("I checked. Allow sending"))}
                  onPress={() => setDelivery(undefined)}
                />
              </View>
            ) : null}
            {canSend ? (
              <ComposerSurface
                style={{
                  borderRadius: chrome.borderRadius,
                  paddingVertical: chrome.paddingVertical,
                }}
                animateLayout={false}
              >
                <View className="flex-row items-end py-0.5 pl-4 pr-1">
                  <TextInput
                    accessibilityLabel={m(msg("Message"))}
                    placeholder={m(msg("Message"))}
                    className="max-h-36 min-h-11 flex-1 py-2 font-t3-regular"
                    style={textStyle}
                    multiline
                    editable={!sending}
                    maxLength={16_384}
                    value={draft}
                    onChangeText={setDraft}
                  />
                  <ComposerActionButton
                    accessibilityLabel={m(msg("Send"))}
                    size={chrome.controlSize}
                    icon="arrow.up"
                    disabled={!draft.trim() || unconfirmed || sending}
                    onPress={() => void sendPrompt()}
                  />
                </View>
              </ComposerSurface>
            ) : (
              <ReadOnlyComposerBar>
                <Text className="flex-1 text-xs text-foreground-muted">
                  {m(msg("This agent is unavailable for messaging."))}
                </Text>
              </ReadOnlyComposerBar>
            )}
          </View>
        </KeyboardAvoidingView>
      </ScreenContent>
    </View>
  );
}
