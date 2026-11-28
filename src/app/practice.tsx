import { useEffect, useRef, useState } from "react";
import { SymbolView } from "expo-symbols";
import {
	ActivityIndicator,
	Keyboard,
	KeyboardAvoidingView,
	Modal,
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
import { LanguageCodeChip } from "@/components/language-code-chip";
import { Mcq } from "@/components/mcq";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";
import {
	availableActivityKinds,
	canCreateMultipleChoice,
	createPracticeActivity,
	loadPracticePairs,
	type ActivityKind,
	type PracticeActivity,
	type PracticePair,
} from "@/lib/practice";

function filterPairsByTargetLanguage(
	pairs: PracticePair[],
	languages: LanguageCode[] | null,
) {
	return languages === null
		? pairs
		: pairs.filter((pair) => languages.includes(pair.targetLanguage));
}

function languageName(code: LanguageCode) {
	return (
		LANGUAGES.find((language) => language.code === code)?.label ??
		code.toUpperCase()
	);
}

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
	const [targetLanguageFilter, setTargetLanguageFilter] =
		useState<LanguageCode[] | null>(null);
	const [draftTargetLanguages, setDraftTargetLanguages] = useState<
		LanguageCode[]
	>([]);
	const [filterOpen, setFilterOpen] = useState(false);
	const mounted = useRef(false);
	const usedFillBlankKeys = useRef(new Set<string>());
	const availableTargetLanguages = Array.from(
		new Set(pairs.map((pair) => pair.targetLanguage)),
	);
	const filteredPairs = filterPairsByTargetLanguage(
		pairs,
		targetLanguageFilter,
	);
	const allDraftTargetLanguagesSelected =
		availableTargetLanguages.length > 0 &&
		availableTargetLanguages.every((language) =>
			draftTargetLanguages.includes(language),
		);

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
			setActivity(
				chooseActivity(
					filterPairsByTargetLanguage(
						loadedPairs,
						targetLanguageFilter,
					),
					null,
					usedFillBlankKeys.current,
				),
			);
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
			filteredPairs,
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

	function openFilter() {
		Keyboard.dismiss();
		setDraftTargetLanguages(
			targetLanguageFilter === null
				? availableTargetLanguages
				: targetLanguageFilter.filter((language) =>
						availableTargetLanguages.includes(language),
					),
		);
		setFilterOpen(true);
	}

	function toggleDraftTargetLanguage(language: LanguageCode) {
		const nextLanguages = draftTargetLanguages.includes(language)
			? draftTargetLanguages.filter((candidate) => candidate !== language)
			: [...draftTargetLanguages, language];
		setDraftTargetLanguages(nextLanguages);
		updateTargetLanguageFilter(nextLanguages);
	}

	function updateTargetLanguageFilter(languages: LanguageCode[]) {
		const allSelected =
			availableTargetLanguages.length > 0 &&
			availableTargetLanguages.every((language) =>
				languages.includes(language),
			);
		const nextFilter = allSelected
			? null
			: languages.filter((language) =>
					availableTargetLanguages.includes(language),
				);
		const nextPairs = filterPairsByTargetLanguage(pairs, nextFilter);

		setTargetLanguageFilter(nextFilter);
		usedFillBlankKeys.current.clear();
		setActivity(chooseActivity(nextPairs, null, usedFillBlankKeys.current));
		setAnswer(null);
		setRevealed(false);
		setError("");
		setVersion((current) => current + 1);
	}

	function selectAllTargetLanguages() {
		setDraftTargetLanguages(availableTargetLanguages);
		updateTargetLanguageFilter(availableTargetLanguages);
	}

	function closeFilter() {
		setFilterOpen(false);
	}

	const needsMoreForMultipleChoice =
		filteredPairs.length > 0 && !canCreateMultipleChoice(filteredPairs);

	return (
		<KeyboardAvoidingView
			behavior={Platform.OS === "ios" ? "padding" : undefined}
			style={styles.container}
		>
			<Pressable
				accessible={false}
				onPress={
					activity && !loading && !error ? nextActivity : undefined
				}
				style={styles.container}
			>
				<ScrollView
					key={version}
					scrollEnabled={Platform.OS !== "web"}
					keyboardShouldPersistTaps="handled"
					contentContainerStyle={[
						styles.content,
						{ paddingTop: insets.top + 36 },
					]}
				>
					{needsMoreForMultipleChoice ? (
						<Text style={styles.notice}>
							Multiple choice needs at least four distinct
							translations in a language pair. Collect more
							encounters first.
						</Text>
					) : null}

					{pairs.length > 0 && !loading ? (
						<View style={styles.activityToolbar}>
							{activity ? (
								<LanguageCodeChip
									code={activity.promptLanguage}
								/>
							) : (
								<View style={styles.toolbarPlaceholder} />
							)}
							<Pressable
								accessibilityRole="button"
								accessibilityLabel="Filter practice activities"
								accessibilityState={{
									expanded: filterOpen,
									selected: targetLanguageFilter !== null,
								}}
								onPress={(event) => {
									event.stopPropagation();
									openFilter();
								}}
								style={({ pressed }) => [
									styles.filterButton,
									pressed && styles.pressed,
								]}
							>
								<SymbolView
									name={{
										ios: "line.3.horizontal.decrease",
										android: "filter_list",
										web: "filter_list",
									}}
									size={22}
									tintColor="#262626"
									style={styles.filterIcon}
								/>
								{targetLanguageFilter !== null ? (
									<View style={styles.filterIndicator} />
								) : null}
							</Pressable>
						</View>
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
					) : !filteredPairs.length ? (
						<Text style={styles.message}>
							No activities match the selected target languages.
							Adjust the filter to continue practicing.
						</Text>
					) : activity ? (
						<>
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
				<Modal
					visible={filterOpen}
					transparent
					animationType="fade"
					onRequestClose={closeFilter}
				>
					<View style={styles.modalBackdrop}>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Close target language filter"
							onPress={(event) => {
								event.stopPropagation();
								closeFilter();
							}}
							style={StyleSheet.absoluteFill}
						/>
						<View style={styles.filterMenu}>
							<ScrollView
								style={styles.filterMenuScroll}
								showsVerticalScrollIndicator
							>
								<Text style={styles.filterTitle}>
									Filter by target language
								</Text>
								<Pressable
									accessibilityRole="checkbox"
									accessibilityState={{
										checked:
											allDraftTargetLanguagesSelected,
									}}
									onPress={(event) => {
										event.stopPropagation();
										selectAllTargetLanguages();
									}}
									style={({ pressed }) => [
										styles.filterOption,
										allDraftTargetLanguagesSelected &&
											styles.selectedFilterOption,
										pressed && styles.pressed,
									]}
								>
									<Text
										style={[
											styles.filterOptionText,
											allDraftTargetLanguagesSelected &&
												styles.selectedFilterOptionText,
										]}
									>
										All target languages
									</Text>
									{allDraftTargetLanguagesSelected ? (
										<SymbolView
											name={{
												ios: "checkmark",
												android: "check",
												web: "check",
											}}
											size={18}
											tintColor="#262626"
											style={styles.filterCheckIcon}
										/>
									) : null}
								</Pressable>
								{availableTargetLanguages.map((language) => {
									const selected =
										draftTargetLanguages.includes(language);
									return (
										<Pressable
											key={language}
											accessibilityRole="checkbox"
											accessibilityState={{
												checked: selected,
											}}
											onPress={(event) => {
												event.stopPropagation();
												toggleDraftTargetLanguage(
													language,
												);
											}}
											style={({ pressed }) => [
												styles.filterOption,
												selected &&
													styles.selectedFilterOption,
												pressed && styles.pressed,
											]}
										>
											<Text
												style={[
													styles.filterOptionText,
													selected &&
														styles.selectedFilterOptionText,
												]}
											>
												{languageName(language)}
											</Text>
											{selected ? (
												<SymbolView
													name={{
														ios: "checkmark",
														android: "check",
														web: "check",
													}}
													size={18}
													tintColor="#262626"
													style={
														styles.filterCheckIcon
													}
												/>
											) : null}
										</Pressable>
									);
								})}
							</ScrollView>
						</View>
					</View>
				</Modal>
			</Pressable>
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
	activityToolbar: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	toolbarPlaceholder: { flex: 1 },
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
	filterButton: {
		width: 46,
		height: 46,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: "#FFFFFF",
	},
	filterIcon: { width: 22, height: 22 },
	filterIndicator: {
		position: "absolute",
		top: 8,
		right: 8,
		width: 7,
		height: 7,
		borderRadius: 4,
		backgroundColor: "#262626",
	},
	modalBackdrop: {
		flex: 1,
		justifyContent: "center",
		padding: 24,
		backgroundColor: "rgba(0, 0, 0, 0.35)",
	},
	filterMenu: {
		alignSelf: "flex-end",
		width: "100%",
		maxWidth: 320,
		maxHeight: "85%",
		borderRadius: 16,
		backgroundColor: "#FFFFFF",
		padding: 16,
	},
	filterMenuScroll: { flexShrink: 1 },
	filterTitle: {
		color: "#262626",
		fontSize: 17,
		fontWeight: "700",
		marginBottom: 8,
	},
	filterOption: {
		minHeight: 44,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		borderRadius: 10,
		paddingHorizontal: 10,
	},
	selectedFilterOption: { backgroundColor: "#F0F0F0" },
	filterOptionText: { color: "#525252", fontSize: 15 },
	selectedFilterOptionText: { color: "#262626", fontWeight: "600" },
	filterCheckIcon: { width: 18, height: 18 },
	pressed: { opacity: 0.75 },
});
