import { Tabs } from "expo-router";
import { CalendarDays, Home, Settings, UtensilsCrossed } from "lucide-react-native";
import { SARAI_COLORS } from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export default function OwnerTabsLayout() {
  const { t } = useI18n();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: SARAI_COLORS.canvasDark,
          borderTopWidth: 1,
          borderTopColor: SARAI_COLORS.hairlineDark,
          height: 72,
          paddingBottom: 6,
          paddingTop: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarIconStyle: {
          marginBottom: 0,
        },
        tabBarActiveTintColor: "#FFFFFF",
        tabBarInactiveTintColor: "#71717A",
        tabBarLabelStyle: {
          fontFamily: "JetBrainsMono_700Bold",
          fontSize: 10,
          letterSpacing: 1,
          lineHeight: 14,
          marginTop: 0,
          marginBottom: 2,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: t("tab.home"),
          tabBarIcon: ({ color }) => <Home size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: t("tab.menu"),
          tabBarIcon: ({ color }) => <UtensilsCrossed size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="log"
        options={{
          title: t("tab.records"),
          tabBarIcon: ({ color }) => <CalendarDays size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t("tab.settings"),
          popToTopOnBlur: true,
          tabBarIcon: ({ color }) => <Settings size={18} color={color} />,
        }}
        listeners={({ navigation }) => ({
          tabPress: () => {
            navigation.navigate("settings", { screen: "index" });
          },
        })}
      />
    </Tabs>
  );
}
