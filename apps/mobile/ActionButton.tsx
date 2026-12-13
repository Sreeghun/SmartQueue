import { useTheme } from "@react-navigation/native";
import { useState, type ReactNode, type Ref } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

type Props = {
  children: ReactNode;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  busy?: boolean;
  selected?: boolean;
  buttonRef?: Ref<View>;
  expanded?: boolean;
  wrapLabel?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
};

export function ActionButton({
  children, onPress, disabled = false, secondary = false, busy = false, selected,
  buttonRef, expanded, wrapLabel, onFocus, onBlur,
}: Props) {
  const { colors, dark } = useTheme();
  const [pressed, setPressed] = useState(false);
  const unavailable = disabled || busy;
  const activePress = pressed && !unavailable;
  const primary = dark
    ? { fill: "#BFA5FF", pressed: "#AA8BFA", label: "#221237" }
    : { fill: "#503293", pressed: "#402572", label: "#FFFFFF" };
  const outline = dark ? "#9E87CA" : "#7256A5";
  const fill = secondary
    ? activePress || selected || expanded
      ? dark ? "#35254C" : "#EEE6FA"
      : colors.card
    : activePress ? primary.pressed : primary.fill;
  return (
    <View style={[styles.frame, {
      backgroundColor: fill,
      borderColor: secondary ? outline : fill,
      opacity: unavailable ? 0.58 : 1,
    }]}>
      <Pressable
        ref={buttonRef}
        onFocus={onFocus}
        onBlur={onBlur}
        accessibilityRole="button"
        accessibilityState={{ disabled: unavailable, selected, expanded }}
        aria-expanded={expanded}
        aria-busy={busy || undefined}
        disabled={disabled}
        onPressIn={() => { if (!unavailable) setPressed(true); }}
        onPressOut={() => setPressed(false)}
        onPress={() => { if (!unavailable) onPress(); }}
      >
        <View style={styles.target}>
          <Text style={[styles.label, {
            color: secondary ? colors.text : primary.label,
            ...(wrapLabel && Platform.OS === "web" ? { overflowWrap: "anywhere" as const, maxWidth: "100%" } : {}),
          }]}>
            {children}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { maxWidth: "100%", flexShrink: 1, borderWidth: 1, borderRadius: 13 },
  target: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, alignItems: "center", justifyContent: "center" },
  label: { flexShrink: 1, fontWeight: "600", textAlign: "center" },
});
