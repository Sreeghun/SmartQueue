import { useTheme } from "@react-navigation/native";
import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";

type Props = { onExplore?: () => void; reduced: boolean };

export function DiscoveryMasthead({ onExplore, reduced }: Props) {
  const { colors, dark } = useTheme();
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
  const accent = dark ? "#E3CDAE" : "#775636";
  const surface = dark ? "#221933" : "#F3ECFA";
  const edge = dark ? "#574568" : "#D8CAE5";
  const supporting = dark ? "#E2D7EE" : "#493A57";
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
        <Pressable
          accessibilityRole="button"
          onPress={onExplore}
          style={({ pressed }) => [styles.primary, { backgroundColor: pressed ? "#503293" : "#5E3BAB" }]}
        >
          <Text style={styles.primaryText}>Explore appointments</Text>
        </Pressable>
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
    fontFamily: Platform.select({ android: "serif", ios: "Georgia", default: "Georgia, serif" }),
    fontSize: 38,
    letterSpacing: -0.8,
  },
  subtitle: { fontSize: 15, lineHeight: 23, maxWidth: 400 },
  primary: {
    alignSelf: "flex-start",
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 6,
  },
  primaryText: { color: "#FFF", fontSize: 15, fontWeight: "700", textAlign: "center" },
});
