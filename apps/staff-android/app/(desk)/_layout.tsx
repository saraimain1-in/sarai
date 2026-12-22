import { Tabs } from "expo-router";
import { CalendarPlus, LayoutGrid, PackageCheck } from "lucide-react-native";
import { SARAI_COLORS } from "@sarai/shared";

export default function FrontDeskTabsLayout() {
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
        tabBarItemStyle: { paddingVertical: 2 },
        tabBarIconStyle: { marginBottom: 0 },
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
          title: "DESK",
          tabBarIcon: ({ color }) => <LayoutGrid size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="bookings"
        options={{
          title: "BOOKINGS",
          tabBarIcon: ({ color }) => <CalendarPlus size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: "STOCK",
          tabBarIcon: ({ color }) => <PackageCheck size={18} color={color} />,
        }}
      />
    </Tabs>
  );
}
