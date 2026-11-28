import { router, Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FillInTheBlank } from "@/components/fillintheblank";
import { Flashcard } from "@/components/flashcard";
import { Mcq } from "@/components/mcq";
import {
  availableActivityKinds,
  canCreateMultipleChoice,
  createPracticeActivity,
  loadPracticePairs,
  type ActivityKind,
  type PracticeActivity,
  type PracticePair,
} from "@/lib/practice";

const labels: Record<ActivityKind, string> = {
	mcq: "Multiple choice",
	fillintheblank: "Fill in the blank",
	flashcard: "Flashcard",
};

function chooseActivity(
	pairs: PracticePair[],
	previousKind: ActivityKind | null,
	usedFillBlankKeys: Set<string>,
): PracticeActivity | null {
	const availableKinds = availableActivityKinds(pairs);
	const alternatives = availableKinds.filter((kind) => kind !== previousKind);
	const kinds = alternatives.length ? alternatives : availableKinds;
	if (!kinds.length) return null;

	const kind = kinds[Math.floor(Math.random() * kinds.length)];
	let activity = createPracticeActivity(pairs, kind, usedFillBlankKeys);
	if (!activity && kind === "fillintheblank") {
		const lastBlankKey = Array.from(usedFillBlankKeys).pop();
		usedFillBlankKeys.clear();
		if (lastBlankKey) usedFillBlankKeys.add(lastBlankKey);
		activity = createPracticeActivity(pairs, kind, usedFillBlankKeys);
		if (!activity && lastBlankKey) {
			usedFillBlankKeys.clear();
			activity = createPracticeActivity(pairs, kind, usedFillBlankKeys);
		}
	}
	if (activity?.fillBlankKey) {
		usedFillBlankKeys.add(activity.fillBlankKey);
	}
	return activity;
}

function errorMessage(error: unknown) {
	return error instanceof Error
		? error.message
		: "Could not load your library.";
}

export default function PracticePage() {
	const insets = useSafeAreaInsets();
	const [pairs, setPairs] = useState<PracticePair[]>([]);
	const [activity, setActivity] = useState<PracticeActivity | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [answer, setAnswer] = useState<string | null>(null);
	const [revealed, setRevealed] = useState(false);
	const [version, setVersion] = useState(0);
	const mounted = useRef(false);
	const usedFillBlankKeys = useRef(new Set<string>());

	useEffect(() => {
		mounted.current = true;
		void reload();
		return () => {
			mounted.current = false;
			Keyboard.dismiss();
		};
	}, []);

	async function reload() {
		setLoading(true);
		setError("");
		try {
			const loadedPairs = await loadPracticePairs();
			if (!mounted.current) return;
			setPairs(loadedPairs);
			usedFillBlankKeys.current.clear();
			setActivity(chooseActivity(loadedPairs, null, usedFillBlankKeys.current));
			setAnswer(null);
			setRevealed(false);
			setVersion((current) => current + 1);
		} catch (loadError) {
			console.error("Could not load practice encounters", loadError);
			if (mounted.current) setError(errorMessage(loadError));
		} finally {
			if (mounted.current) setLoading(false);
		}
	}

	function nextActivity() {
		const next = chooseActivity(
			pairs,
			activity?.kind ?? null,
			usedFillBlankKeys.current,
		);
		if (!next) {
			setError(
				"Collect more translated encounters in your Library first.",
			);
			return;
		}
		Keyboard.dismiss();
		setActivity(next);
		setAnswer(null);
		setRevealed(false);
		setError("");
		setVersion((current) => current + 1);
	}

	function reveal(value: string | null = null) {
		setAnswer(value);
		setRevealed(true);
		Keyboard.dismiss();
	}

	const needsMoreForMultipleChoice =
		pairs.length > 0 && !canCreateMultipleChoice(pairs);

	return (
		<KeyboardAvoidingView
			behavior={Platform.OS === "ios" ? "padding" : undefined}
			style={styles.container}
		>
			<Stack.Screen options={{ gestureEnabled: false }} />
			<View style={styles.container}>
				<ScrollView
					key={version}
					keyboardShouldPersistTaps="handled"
					contentContainerStyle={[
						styles.content,
						{ paddingTop: insets.top + 36 },
					]}
				>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Exit practice"
						onPress={() => router.back()}
						style={styles.exit}
					>
						<Text style={styles.message}>← Back</Text>
					</Pressable>

					{needsMoreForMultipleChoice ? (
						<Text style={styles.notice}>
							Multiple choice needs at least four distinct
							translations in a language pair. Collect more
							encounters first.
						</Text>
					) : null}

					{loading ? (
						<>
							<ActivityIndicator color="#262626" />
							<Text style={styles.message}>
								Preparing your practice…
							</Text>
						</>
					) : error ? (
						<>
							<Text style={styles.message}>{error}</Text>
							<Pressable
								accessibilityRole="button"
								onPress={() => void reload()}
								style={styles.retry}
							>
								<Text style={styles.retryText}>Retry</Text>
							</Pressable>
						</>
					) : !pairs.length ? (
						<Text style={styles.message}>
							Save translated encounters to your Library first,
							then come back to practice.
						</Text>
					) : activity ? (
						<>
							<Text style={styles.label}>
								{labels[activity.kind]}
							</Text>
							{activity.kind === "mcq" ? (
								<Mcq
									activity={activity}
									answer={answer}
									revealed={revealed}
									onAnswer={reveal}
								/>
							) : activity.kind === "flashcard" ? (
								<Flashcard
									activity={activity}
									revealed={revealed}
									onReveal={() => setRevealed(true)}
									onRate={nextActivity}
								/>
							) : (
								<FillInTheBlank
									activity={activity}
									revealed={revealed}
									onAnswer={reveal}
								/>
							)}
						</>
					) : (
						<Text style={styles.message}>
							Collect more encounters in your Library to start
							practicing.
						</Text>
					)}
				</ScrollView>

				{activity &&
				!loading &&
				!(activity.kind === "flashcard" && revealed) ? (
					<View
						style={[
							styles.footer,
							{ paddingBottom: insets.bottom + 16 },
						]}
					>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={
								revealed
									? "Next activity"
									: "Skip this activity"
							}
							onPress={nextActivity}
							style={styles.next}
						>
							<Text style={styles.message}>
								{revealed ? "Next activity →" : "Skip →"}
							</Text>
						</Pressable>
					</View>
				) : null}
			</View>
		</KeyboardAvoidingView>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: "#FFFFFF" },
	content: {
		flexGrow: 1,
		paddingHorizontal: 24,
		paddingBottom: 24,
		gap: 18,
	},
	label: { color: "#525252", fontSize: 15 },
	exit: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
	message: { color: "#262626", fontSize: 16, lineHeight: 24 },
	notice: {
		color: "#525252",
		fontSize: 14,
		lineHeight: 20,
		padding: 14,
		borderRadius: 12,
		backgroundColor: "#F0F0F0",
	},
	retry: {
		padding: 16,
		backgroundColor: "#F0F0F0",
		borderRadius: 12,
		alignSelf: "flex-start",
	},
	retryText: { color: "#262626", fontSize: 16 },
	footer: {
		flexDirection: "row",
		alignItems: "center",
		paddingHorizontal: 24,
		backgroundColor: "#FFFFFF",
	},
	next: { flex: 1, paddingVertical: 16 },
});
