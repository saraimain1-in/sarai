import { Tabs } from "expo-router";
import { BookUser, CalendarPlus, ConciergeBell, Home, Menu } from "lucide-react-native";
import { SARAI_V2_COLORS } from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export default function FrontDeskTabsLayout() {
  const { fonts, lang } = useI18n();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: SARAI_V2_COLORS.surface,
          borderTopWidth: 1,
          borderTopColor: SARAI_V2_COLORS.borderSubtle,
          height: 68,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarActiveTintColor: SARAI_V2_COLORS.brandPrimary,
        tabBarInactiveTintColor: SARAI_V2_COLORS.inkSecondary,
        tabBarLabelStyle: {
          fontFamily: fonts.bold,
          fontSize: 10,
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: lang === "hi" ? "होम" : "Home",
          tabBarIcon: ({ color }) => <Home size={20} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: lang === "hi" ? "ऑर्डर" : "Orders",
          tabBarIcon: ({ color }) => <ConciergeBell size={20} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="bookings"
        options={{
          title: lang === "hi" ? "बुकिंग" : "Bookings",
          tabBarIcon: ({ color }) => <CalendarPlus size={20} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="register"
        options={{
          title: lang === "hi" ? "रजिस्टर" : "Records",
          tabBarIcon: ({ color }) => <BookUser size={20} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: lang === "hi" ? "मेन्यू" : "Menu",
          tabBarIcon: ({ color }) => <Menu size={20} color={color} strokeWidth={2.2} />,
        }}
      />
    </Tabs>
  );
}
