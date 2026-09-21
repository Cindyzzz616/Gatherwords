import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

type ContactCardProps = {
  name: string;
  phoneNumber: string;
  onPress?: () => void;
  onDelete?: () => void;
};

export function ContactCard({ name, phoneNumber, onPress, onDelete }: ContactCardProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Message ${name}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && onPress && styles.pressed]}
    >
      <View style={styles.content}>
        <View style={styles.textBlock}>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.phoneNumber}>{phoneNumber}</Text>
        </View>

        {onDelete && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Delete ${name}`}
            hitSlop={8}
            onPress={(event) => {
              event.stopPropagation();
              onDelete();
            }}
            style={({ pressed }) => [styles.deleteButton, pressed && styles.deletePressed]}
          >
            <SymbolView
              name={{ ios: "trash", android: "delete", web: "delete" }}
              size={18}
              tintColor="#262626"
              style={styles.deleteIcon}
            />
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "relative",
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: "#F0F0F0",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingRight: 38,
  },
  textBlock: {
    flex: 1,
  },
  name: {
    color: "#262626",
    fontSize: 18,
    fontWeight: "600",
  },
  phoneNumber: {
    marginTop: 4,
    color: "#525252",
    fontSize: 14,
  },
  deleteButton: {
    position: "absolute",
    right: 10,
    top: "50%",
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
    transform: [{ translateY: -14 }],
  },
  deletePressed: {
    opacity: 0.6,
  },
  deleteIcon: {
    width: 18,
    height: 18,
  },
  pressed: { opacity: 0.72, transform: [{ scale: 0.98 }] },
});
