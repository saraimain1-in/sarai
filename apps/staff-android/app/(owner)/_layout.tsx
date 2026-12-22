import { Tabs } from "expo-router";
import { CalendarDays, Home, Settings, UtensilsCrossed } from "lucide-react-native";
import { SARAI_COLORS } from "@sarai/shared";

export default function OwnerTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: SARAI_COLORS.canvasDark,
          borderTopWidth: 1,
          borderTopColor: SARAI_COLORS.hairlineDark,
          height: 68,
          paddingBottom: 10,
          paddingTop: 6,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarActiveTintColor: "#FFFFFF",
        tabBarInactiveTintColor: "#71717A",
        tabBarLabelStyle: {
          fontFamily: "JetBrainsMono_700Bold",
          fontSize: 9,
          letterSpacing: 1.2,
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: "HOME",
          tabBarIcon: ({ color, size }) => <Home size={size - 4} color={color} />,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: "MENU",
          tabBarIcon: ({ color, size }) => (
            <UtensilsCrossed size={size - 4} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="log"
        options={{
          title: "LOG",
          tabBarIcon: ({ color, size }) => (
            <CalendarDays size={size - 4} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "SETTINGS",
          tabBarIcon: ({ color, size }) => (
            <Settings size={size - 4} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
