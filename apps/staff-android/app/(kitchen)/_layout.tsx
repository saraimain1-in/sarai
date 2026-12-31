import { Tabs } from "expo-router";
import { ChefHat, UtensilsCrossed } from "lucide-react-native";
import { SARAI_V2_COLORS } from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export default function KitchenTabsLayout() {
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
          fontSize: 11,
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="kds"
        options={{
          title: lang === "hi" ? "ऑर्डर" : "Orders",
          tabBarIcon: ({ color }) => <ChefHat size={20} color={color} strokeWidth={2.2} />,
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: lang === "hi" ? "मेन्यू" : "Menu",
          tabBarIcon: ({ color }) => <UtensilsCrossed size={20} color={color} strokeWidth={2.2} />,
        }}
      />
    </Tabs>
  );
}
