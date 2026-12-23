import { Tabs } from "expo-router";
import { ChefHat, PackageCheck } from "lucide-react-native";
import { SARAI_COLORS } from "@sarai/shared";
import { useI18n } from "../../lib/i18n";

export default function KitchenTabsLayout() {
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
        name="kds"
        options={{
          title: t("tab.kds"),
          tabBarIcon: ({ color }) => <ChefHat size={18} color={color} />,
        }}
      />
      <Tabs.Screen
        name="stock"
        options={{
          title: t("tab.stock"),
          tabBarIcon: ({ color }) => <PackageCheck size={18} color={color} />,
        }}
      />
    </Tabs>
  );
}
