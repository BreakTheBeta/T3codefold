import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { useCallback, useState, useRef } from "react";
import { BackHandler, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TerminalSurface } from "../terminal/NativeTerminalSurface";

type Grid = { cols: number; rows: number };
type PaneInput =
  | { type: "data"; data: string; encoding?: "binary" }
  | { type: "resize"; cols: number; rows: number };

export function HerdrPaneScreen({
  environmentId,
  coreId,
  terminal,
  title,
  onBack,
  onChat,
}: {
  readonly environmentId: EnvironmentId;
  readonly coreId: string;
  readonly terminal: string;
  readonly title: string;
  readonly onBack: () => void;
  readonly onChat?: () => void;
}) {
  const m = useMessages();
  const { appearance } = useAppearancePreferences();
  const allowInput = useAtomValue(serverEnvironment.herdrPaneInput.permissionAtom(environmentId));
  const write = useAtomCommand(serverEnvironment.herdrPaneInput, { reportFailure: false });
  const latestGrid = useRef<Grid | null>(null);
  const [initialGrid, setInitialGrid] = useState<Grid | null>(null);
  const [keyboardRequest, setKeyboardRequest] = useState(0);
  const [inputFailed, setInputFailed] = useState<string | null>(null);
  const query = useEnvironmentQuery(
    initialGrid
      ? serverEnvironment.herdrPane({ environmentId, input: { coreId, terminal, ...initialGrid } })
      : null,
  );
  const pane = query.data;
  const streamId = pane?.streamId ?? null;
  const active = streamId !== null && !pane?.closed && !query.error;
  const readOnly = pane !== null && (!pane.writable || !allowInput);
  const failedInput = inputFailed !== null && inputFailed === streamId;
  const writable = active && !readOnly && !failedInput;
  const status =
    query.error ??
    (pane?.closed
      ? m(msg("The terminal closed."))
      : failedInput
        ? m(msg("Terminal input failed. Reconnect and try again."))
        : active
          ? null
          : m(msg("Connecting to Herdr Core…")));

  const send = async (input: PaneInput) => {
    if (!streamId || !writable) return;
    const result = await write({ environmentId, input: { streamId, ...input } });
    if (result._tag === "Failure") {
      setInputFailed(streamId);
    }
  };

  const resize = ({ cols, rows }: Grid) => {
    if (cols < 1 || rows < 1) return;
    const grid = { cols: Math.min(500, cols), rows: Math.min(300, rows) };
    const previous = latestGrid.current;
    latestGrid.current = grid;
    if (!initialGrid) setInitialGrid(grid);
    else if (previous?.cols !== grid.cols || previous.rows !== grid.rows) {
      void send({ type: "resize", ...grid });
    }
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

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={title}
        subtitle={active && readOnly ? m(msg("Read-only connection")) : undefined}
        onBack={onBack}
        hideBottomBorder
        actions={[
          ...(onChat
            ? [
                {
                  accessibilityLabel: m(msg("Chat")),
                  icon: "bubble.left" as const,
                  onPress: onChat,
                },
              ]
            : []),
          {
            accessibilityLabel: m(msg("Keyboard")),
            icon: "keyboard",
            disabled: !writable,
            onPress: () => setKeyboardRequest((value) => value + 1),
          },
          {
            accessibilityLabel: m(msg("Reconnect")),
            icon: "arrow.clockwise",
            onPress: () => {
              setInputFailed(null);
              query.refresh();
            },
          },
        ]}
      />
      <ScreenContent>
        <KeyboardAvoidingView className="flex-1" behavior="padding">
          {status ? (
            <Text
              className="px-4 py-2 text-sm text-foreground-muted"
              accessibilityLiveRegion="polite"
            >
              {status}
            </Text>
          ) : null}
          <TerminalSurface
            key={streamId ?? "opening"}
            terminalKey={streamId ?? "opening"}
            style={{ flex: 1 }}
            fontSize={appearance.terminalFontSize}
            buffer=""
            output={pane?.output ?? null}
            grid={pane?.writable ? null : pane?.grid}
            isRunning={active}
            readOnly={!writable}
            autoFocus={false}
            keyboardFocusRequest={keyboardRequest}
            touchInput
            onResize={resize}
            onInput={(data, encoding) =>
              void send({ type: "data", data, ...(encoding ? { encoding } : {}) })
            }
            onPaste={(data) => void send({ type: "data", data })}
          />
        </KeyboardAvoidingView>
      </ScreenContent>
    </View>
  );
}
