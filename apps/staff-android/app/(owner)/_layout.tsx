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
          title: "HOME",
          tabBarIcon: ({ color }) => <Home size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="menu"
        options={{
          title: "MENU",
          tabBarIcon: ({ color }) => <UtensilsCrossed size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="log"
        options={{
          title: "RECORDS",
          tabBarIcon: ({ color }) => <CalendarDays size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: "SETTINGS",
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
