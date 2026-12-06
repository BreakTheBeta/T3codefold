import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import type { EnvironmentId, HerdrConnectSnapshot } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

import { HerdrPaneScreen } from "./HerdrPaneScreen";
import { HerdrConversationScreen } from "./HerdrConversationScreen";

type Terminal = Extract<HerdrConnectSnapshot, { status: "connected" }>["terminals"][number];
const EMPTY_TERMINALS: readonly Terminal[] = [];
const keyExtractor = (terminal: Terminal) => terminal.address;

function TerminalRow({ item, open }: { item: Terminal; open: () => void }) {
  const detail = [item.group, item.provider].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      onPress={open}
      className="min-h-16 flex-row items-center gap-3 rounded-2xl px-3 py-2.5 active:bg-card"
    >
      <View className="size-9 items-center justify-center rounded-xl bg-card">
        <SymbolView name="bubble.left" size={17} tintColorClassName="accent-foreground-secondary" />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-t3-medium" numberOfLines={1}>
          {item.name}
        </Text>
        {detail ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
        {item.state}
      </Text>
      <SymbolView name="chevron.right" size={13} tintColorClassName="accent-foreground-secondary" />
    </Pressable>
  );
}

export function HerdrFactoryScreen({
  environmentId,
  controls,
}: {
  readonly environmentId: EnvironmentId;
  readonly controls: ReactNode;
}) {
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const [selected, select] = useState<{ address: string; pane: boolean } | null>(null);
  const query = useEnvironmentQuery(
    serverEnvironment.herdrConnectSnapshot({ environmentId, input: {} }),
  );
  const connected = query.data?.status === "connected" ? query.data : null;

  const terminal = connected?.terminals.find((item) => item.address === selected?.address);
  if (connected && terminal) {
    const key = JSON.stringify([connected.core.id, terminal.address, terminal.session]);
    const back = () => {
      select(null);
      query.refresh();
    };
    if (selected?.pane) {
      return (
        <HerdrPaneScreen
          key={key}
          environmentId={environmentId}
          coreId={connected.core.id}
          terminal={terminal.address}
          title={terminal.name}
          onBack={back}
          onChat={
            terminal.session ? () => select({ address: terminal.address, pane: false }) : undefined
          }
        />
      );
    }
    return (
      <HerdrConversationScreen
        key={key}
        environmentId={environmentId}
        coreId={connected.core.id}
        terminal={terminal}
        onRefreshTerminal={query.refresh}
        onBack={back}
        onOpenPane={() => select({ address: terminal.address, pane: true })}
      />
    );
  }

  return (
    <SettingsScreen
      title={m(msg("Herdr Connect"))}
      actions={[
        {
          accessibilityLabel: m(msg("Refresh")),
          icon: "arrow.clockwise",
          onPress: query.refresh,
          loading: query.isPending,
        },
      ]}
    >
      {controls}
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        data={connected?.terminals ?? EMPTY_TERMINALS}
        keyExtractor={keyExtractor}
        renderItem={({ item }: LegendListRenderItemProps<Terminal>) => (
          <TerminalRow
            item={item}
            open={() => select({ address: item.address, pane: !item.session })}
          />
        )}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28 }}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={
          <View className="gap-3 py-4">
            {connected?.core.name ? (
              <Text
                className="px-3 font-t3-medium text-xs text-foreground-muted"
                accessibilityRole="header"
              >
                {connected.core.name}
              </Text>
            ) : null}
            {query.error ? (
              <Text accessibilityRole="alert" className="text-danger">
                {query.error}
              </Text>
            ) : query.data?.status === "unconfigured" ? (
              <Text className="text-foreground-muted">
                {m(
                  msg(
                    "Set T3CODE_HERDR_SOCKET on this T3 Code server to connect a Herdr Core socket.",
                  ),
                )}
              </Text>
            ) : !connected ? (
              <Text accessibilityLiveRegion="polite" className="text-foreground-muted">
                {m(msg("Connecting to Herdr Core…"))}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          connected ? (
            <Text className="text-foreground-muted">{m(msg("Herdr Core has no terminals."))}</Text>
          ) : undefined
        }
      />
    </SettingsScreen>
  );
}
