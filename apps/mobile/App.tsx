import "./global.css";

import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { DarkTheme, DefaultTheme, NavigationContainer, useTheme } from "@react-navigation/native";
import { dark, light } from "@smartqueue/design-tokens";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { describeToken, mockToken } from "./lib/mock-token";

type AppTabs = {
  Home: undefined;
  Explore: undefined;
  "My Token": undefined;
  Notifications: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<AppTabs>();

function Screen({ heading, children }: Readonly<{ heading: string; children: ReactNode }>) {
  const { colors } = useTheme();
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1 }} style={{ backgroundColor: colors.background }}>
      <View className="gap-4 px-5 py-6">
        <Text className="text-2xl font-semibold" accessibilityRole="header" style={{ color: colors.text }}>{heading}</Text>
        <Text style={{ color: colors.text }}>Mock workspace using synthetic data</Text>
        {children}
      </View>
    </ScrollView>
  );
}

function ScreenText({ children }: Readonly<{ children: ReactNode }>) {
  const { colors } = useTheme();
  return <Text className="text-base" style={{ color: colors.text }}>{children}</Text>;
}

function TokenSummary() {
  const { colors } = useTheme();
  const { queuePosition, estimate } = describeToken(mockToken);
  return (
    <View className="gap-2 rounded-xl border p-4" style={{ backgroundColor: colors.card, borderColor: colors.border }}>
      <Text className="text-xl font-semibold" accessibilityRole="header" style={{ color: colors.text }}>Token {mockToken.display_number}</Text>
      <ScreenText>Waiting</ScreenText>
      <ScreenText>{queuePosition}</ScreenText>
      <ScreenText>{estimate}</ScreenText>
    </View>
  );
}

function Home({ navigation }: BottomTabScreenProps<AppTabs, "Home">) {
  const { colors } = useTheme();
  return (
    <Screen heading="Active token">
      <TokenSummary />
      <Pressable
        accessibilityRole="button"
        className="min-h-12 justify-center self-start rounded-lg border px-4"
        style={({ pressed }) => ({ borderColor: colors.primary, opacity: pressed ? 0.75 : 1 })}
        onPress={() => navigation.navigate("My Token")}
      >
        <Text className="font-semibold" style={{ color: colors.primary }}>View my token</Text>
      </Pressable>
    </Screen>
  );
}

function Explore() {
  return <Screen heading="Explore businesses"><ScreenText>No mock businesses are available.</ScreenText></Screen>;
}

function MyToken() {
  return <Screen heading="My token"><TokenSummary /></Screen>;
}

function Notifications() {
  return <Screen heading="Notifications"><ScreenText>No mock notifications.</ScreenText></Screen>;
}

function Profile() {
  return <Screen heading="Profile"><ScreenText>Mock customer session</ScreenText></Screen>;
}

export default function App() {
  const isDark = useColorScheme() !== "light";
  const palette = isDark ? dark : light;
  const baseTheme = isDark ? DarkTheme : DefaultTheme;
  const theme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: palette.background,
      border: palette.border,
      card: palette.surface,
      primary: palette.primary,
      text: palette.text,
    },
  };

  return (
    <SafeAreaProvider>
      <StatusBar style={isDark ? "light" : "dark"} />
      <NavigationContainer theme={theme}>
        <Tab.Navigator screenOptions={{ animation: "none", tabBarInactiveTintColor: palette.muted }}>
          <Tab.Screen name="Home" component={Home} />
          <Tab.Screen name="Explore" component={Explore} />
          <Tab.Screen name="My Token" component={MyToken} />
          <Tab.Screen name="Notifications" component={Notifications} />
          <Tab.Screen name="Profile" component={Profile} />
        </Tab.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
