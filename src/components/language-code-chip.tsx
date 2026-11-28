import { Pressable, StyleSheet, Text, View, type PressableProps } from "react-native";
import type { LanguageCode } from "@/lib/languages";

type LanguageCodeChipProps = {
  code: LanguageCode;
  accessibilityLabel?: string;
  accessibilityState?: PressableProps["accessibilityState"];
  onPress?: () => void;
};

export function LanguageCodeChip({
  code,
  accessibilityLabel,
  accessibilityState,
  onPress,
}: LanguageCodeChipProps) {
  const content = <Text style={styles.text}>{code.toUpperCase()}</Text>;

  if (!onPress) {
    return <View style={[styles.container, styles.static]}>{content}</View>;
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? code.toUpperCase()}
      accessibilityState={accessibilityState}
      onPress={onPress}
      style={({ pressed }) => [styles.container, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    minWidth: 48,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "#F0F0F0",
    alignItems: "center",
    justifyContent: "center",
  },
  static: { alignSelf: "flex-start" },
  pressed: { backgroundColor: "#DCDCDC" },
  text: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.8,
    color: "#262626",
  },
});
