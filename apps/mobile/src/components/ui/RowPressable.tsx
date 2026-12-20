import { ControllerPressable } from "../../features/controller/ControllerPressable";
import type { ComponentProps, ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";

import { cn } from "../../lib/cn";
import { useHoverGesture } from "../../lib/useHoverGesture";

const SUPPORTS_POINTER_HOVER = Platform.OS !== "ios" || Platform.isPad;

type RowPressableProps = Omit<ComponentProps<typeof Pressable>, "children"> & {
  readonly controllerActivate?: () => void;
  readonly controllerKey?: string;
  readonly controllerThread?: boolean;
  readonly children: ReactNode;
  readonly interactionClassName?: string;
  readonly interactionOpacity?: number;
};

function RowTarget({
  controllerActivate,
  controllerKey,
  controllerThread,
  interactionClassName: _interactionClassName,
  interactionOpacity: _interactionOpacity,
  className,
  ...props
}: RowPressableProps) {
  const rowClassName = cn("relative overflow-hidden", className);
  return controllerActivate ? (
    <ControllerPressable
      {...props}
      choice={["menuitem", "radio", "checkbox"].includes(props.accessibilityRole ?? "")}
      onActivate={controllerActivate}
      thread={controllerThread}
      controllerKey={controllerKey}
      className={rowClassName}
    />
  ) : (
    <Pressable {...props} className={rowClassName} />
  );
}

function HoverableRowPressable({
  children,
  interactionClassName = "bg-row-hover",
  interactionOpacity = 1,
  ...props
}: RowPressableProps) {
  const { hovered, hoverGesture } = useHoverGesture(props.disabled ?? false);
  return (
    <GestureDetector gesture={hoverGesture}>
      <RowTarget {...props}>
        <View
          pointerEvents="none"
          className={cn("absolute inset-0", interactionClassName)}
          style={{ opacity: props.disabled || !hovered ? 0 : interactionOpacity }}
        />
        {children}
      </RowTarget>
    </GestureDetector>
  );
}

export function RowPressable(props: RowPressableProps) {
  return SUPPORTS_POINTER_HOVER ? <HoverableRowPressable {...props} /> : <RowTarget {...props} />;
}
