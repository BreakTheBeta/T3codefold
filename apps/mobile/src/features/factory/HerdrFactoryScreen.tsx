import { LegendList, type LegendListRenderItemProps } from "@legendapp/list/react-native";
import type { EnvironmentId, HerdrConnectSnapshot } from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

type Terminal = Extract<HerdrConnectSnapshot, { status: "connected" }>["terminals"][number];
const EMPTY_TERMINALS: readonly Terminal[] = [];
const keyExtractor = (terminal: Terminal) => terminal.address;

function renderTerminal({ item }: LegendListRenderItemProps<Terminal>) {
  return (
    <View className="gap-1 border-b border-border-subtle py-3">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="flex-1 font-t3-semibold" numberOfLines={2}>
          {item.name}
        </Text>
        <Text className="shrink text-xs text-foreground-muted" numberOfLines={2}>
          {item.state}
        </Text>
      </View>
      {item.group || item.provider ? (
        <Text className="text-xs text-foreground-muted">
          {[item.group, item.provider].filter(Boolean).join(" · ")}
        </Text>
      ) : null}
      {item.workingDirectory ? (
        <Text className="text-xs text-foreground-muted" numberOfLines={1} ellipsizeMode="head">
          {item.workingDirectory}
        </Text>
      ) : null}
    </View>
  );
}

export function HerdrFactoryScreen({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const query = useEnvironmentQuery(
    serverEnvironment.herdrConnectSnapshot({ environmentId, input: {} }),
  );
  const connected = query.data?.status === "connected" ? query.data : null;

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      data={connected?.terminals ?? EMPTY_TERMINALS}
      keyExtractor={keyExtractor}
      renderItem={renderTerminal}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28 }}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={
        <View className="gap-3 py-4">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="font-t3-bold text-lg" accessibilityRole="header">
                {connected?.core.name || m(msg("Herdr Core"))}
              </Text>
              {connected ? (
                <Text className="text-xs text-foreground-muted">
                  {m(msg("Read-only connection"))}
                </Text>
              ) : null}
            </View>
            <Button
              label={m(msg("Refresh"))}
              size="compact"
              loading={query.isPending}
              onPress={query.refresh}
            />
          </View>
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
  );
}
