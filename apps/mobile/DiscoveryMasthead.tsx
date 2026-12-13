import { useTheme } from "@react-navigation/native";
import { editorialTypeface, useEditorialPalette } from "./PremiumHeading";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";

type Props = { onExplore?: () => void; reduced: boolean };

export function DiscoveryMasthead({ onExplore, reduced }: Props) {
  const { colors, dark } = useTheme();
  const [pressed, setPressed] = useState(false);
  const rise = useRef(new Animated.Value(0)).current;
  const hasEntered = useRef(false);
  useEffect(() => {
    if (reduced || hasEntered.current) return;
    hasEntered.current = true;
    rise.setValue(6);
    const entrance = Animated.timing(rise, {
      toValue: 0,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    });
    entrance.start();
    return () => {
      entrance.stop();
      rise.setValue(0);
    };
  }, [reduced, rise]);
  const { gold: accent, tint: surface, edge, supporting } = useEditorialPalette();
  const action = dark
    ? { fill: "#BFA5FF", pressed: "#AA8BFA", label: "#221237" }
    : { fill: "#503293", pressed: "#402572", label: "#FFFFFF" };
  return (
    <Animated.View style={[styles.masthead, { backgroundColor: surface, borderColor: edge, transform: [{ translateY: rise }] }]}>
      <View style={styles.signature}>
        <View aria-hidden style={[styles.rule, { backgroundColor: accent }]} />
        <Text style={[styles.eyebrow, { color: accent }]}>{onExplore ? "WINTERFELL" : "WINTERFELL / EXPLORE"}</Text>
      </View>
      <Text accessibilityRole="header" style={[styles.headline, { color: colors.text }]}>
        {onExplore ? "Make time yours." : "Discover your next visit"}
      </Text>
      <Text style={[styles.subtitle, { color: supporting }]}>
        {onExplore
          ? "Find a business you like, choose a professional, and book a time that suits you."
          : "Browse by business or narrow your search by service, area, or price."}
      </Text>
      {onExplore && (
        <View style={[styles.primaryFrame, { backgroundColor: pressed ? action.pressed : action.fill }]}>
          <Pressable
            accessibilityRole="button"
            onPress={onExplore}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
          >
            <View style={styles.primary}>
              <Text style={[styles.primaryText, { color: action.label }]}>Explore appointments</Text>
            </View>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  masthead: {
    borderWidth: 1,
    borderRadius: 24,
    paddingVertical: 26,
    paddingHorizontal: 23,
    gap: 13,
  },
  signature: { flexDirection: "row", alignItems: "center", gap: 9 },
  rule: { width: 23, height: 1, flexShrink: 0 },
  eyebrow: { flexShrink: 1, fontSize: 11, fontWeight: "700", letterSpacing: 2 },
  headline: {
    fontFamily: editorialTypeface,
    fontSize: 38,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: 15, lineHeight: 23, maxWidth: 400 },
  primaryFrame: { alignSelf: "stretch", maxWidth: "100%", borderRadius: 12, marginTop: 6 },
  primary: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  primaryText: { flexShrink: 1, fontSize: 15, fontWeight: "700", textAlign: "center" },
});
