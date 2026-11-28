import { SymbolView } from "expo-symbols";
import { Pressable, Text, View } from "react-native";
import type { PracticeActivity } from "@/lib/practice";
import { practiceStyles as styles } from "./practice-styles";

export function Flashcard({ activity, revealed, onReveal, onRate }: {
  activity: PracticeActivity;
  revealed: boolean;
  onReveal: () => void;
  onRate: () => void;
}) {
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={revealed ? "Flashcard answer" : "Flip flashcard"}
        onPress={onReveal}
        style={styles.card}
      >
        <Text style={styles.cardSideLabel}>
          {revealed ? activity.answerLanguage : activity.promptLanguage}
        </Text>
        <Text style={styles.prompt}>
          {revealed ? activity.answer : activity.prompt}
        </Text>
        {!revealed ? <Text style={styles.hint}>Tap to flip</Text> : null}
      </Pressable>
      {revealed ? (
        <View style={styles.ratingButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="I knew this"
            onPress={onRate}
            style={[styles.ratingButton, styles.knewButton]}
          >
            <SymbolView
              name={{ ios: "checkmark", android: "check", web: "check" }}
              size={24}
              tintColor="#147A3E"
              style={styles.ratingIcon}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="I need to practice this"
            onPress={onRate}
            style={[styles.ratingButton, styles.repeatButton]}
          >
            <SymbolView
              name={{ ios: "xmark", android: "close", web: "close" }}
              size={24}
              tintColor="#B42318"
              style={styles.ratingIcon}
            />
          </Pressable>
        </View>
      ) : null}
    </>
  );
}
