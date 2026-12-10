import { useTheme } from "@react-navigation/native";
import { Platform, StyleSheet, Text, View } from "react-native";

export const editorialTypeface = Platform.select({
  android: "serif",
  ios: "Georgia",
  default: "Georgia, serif",
});

export function useEditorialPalette() {
  const { dark } = useTheme();
  return dark
    ? { gold: "#E3CDAE", tint: "#221933", edge: "#574568", supporting: "#E2D7EE" }
    : { gold: "#775636", tint: "#F3ECFA", edge: "#D8CAE5", supporting: "#493A57" };
}

export function PremiumHeading({ eyebrow, title, detail, compact = false }: {
  eyebrow: string; title: string; detail?: string; compact?: boolean;
}) {
  const { colors } = useTheme();
  const tone = useEditorialPalette();
  return (
    <View style={[styles.header, { backgroundColor: tone.tint, borderColor: tone.edge }, compact && styles.compact]}>
      <View style={styles.signature}>
        <View aria-hidden style={[styles.rule, { backgroundColor: tone.gold }]} />
        <Text style={[styles.eyebrow, { color: tone.gold }]}>{eyebrow}</Text>
      </View>
      <Text accessibilityRole="header" style={[styles.title, compact && styles.compactTitle, { color: colors.text }]}>{title}</Text>
      {detail ? <Text style={[styles.detail, { color: tone.supporting }]}>{detail}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { borderWidth: 1, borderRadius: 24, paddingHorizontal: 22, paddingVertical: 24, gap: 11 },
  compact: { paddingHorizontal: 17, paddingVertical: 17, borderRadius: 18 },
  signature: { flexDirection: "row", alignItems: "center", gap: 9 },
  rule: { width: 23, height: 1, flexShrink: 0 },
  eyebrow: { flexShrink: 1, fontSize: 11, fontWeight: "700", letterSpacing: 1.7, textTransform: "uppercase" },
  title: { fontFamily: editorialTypeface, fontSize: 36, letterSpacing: -0.7, flexShrink: 1 },
  compactTitle: { fontSize: 29, letterSpacing: -0.4 },
  detail: { fontSize: 15, lineHeight: 22, maxWidth: 480 },
});
