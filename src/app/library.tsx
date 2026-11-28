import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";
import { useFocusEffect } from "expo-router";
import { SymbolView } from "expo-symbols";
import { getDownloadURL, ref } from "firebase/storage";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import ReanimatedSwipeable, {
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { SafeAreaView } from "react-native-safe-area-context";

import { LanguageCodeChip } from "@/components/language-code-chip";
import { ensureUser } from "@/lib/ensureUser";
import { storage } from "@/lib/firebaseConfig";
import {
  LANGUAGES,
  type LanguageCode,
  type UserLanguages,
} from "@/lib/languages";
import {
  loadLibraryEntries,
  removeLibraryEntry,
  saveLibraryEntryTranslation,
  type LibraryEntry,
} from "@/lib/library";
import { translateText } from "@/lib/translateText";
import { loadUserLanguages } from "@/lib/userLanguages";

type TranslationPlan = {
	sourceLanguage: LanguageCode;
	targetLanguage: LanguageCode;
	targetDisplayLanguage: LanguageCode;
	sourceIsNative: boolean;
	cachedText?: string;
};

type TranslationState =
	| { status: "loading" }
	| { status: "ready"; targetText: string; nativeText: string }
	| { status: "error"; message: string };

type SourceFilter = "all" | LibraryEntry["source"];
type TargetLanguageFilter = "all" | LanguageCode;

function languageName(code: LanguageCode) {
	return (
		LANGUAGES.find((language) => language.code === code)?.label ??
		code.toUpperCase()
	);
}

function translationPlan(
	entry: LibraryEntry,
	languages: UserLanguages,
): TranslationPlan | null {
	const primaryTargetLanguage = languages.targetLanguage[0];
	const primaryNativeLanguage = languages.nativeLanguage[0];
	if (!primaryTargetLanguage || !primaryNativeLanguage) return null;

	const sourceLanguage = entry.language ?? primaryTargetLanguage;
	const sourceIsNative =
		entry.language !== null &&
		languages.nativeLanguage.includes(sourceLanguage) &&
		!languages.targetLanguage.includes(sourceLanguage);
	const targetLanguage = sourceIsNative
		? primaryTargetLanguage
		: primaryNativeLanguage;
	const cachedText =
		entry.translation?.sourceLanguage === sourceLanguage &&
		entry.translation.targetLanguage === targetLanguage
			? entry.translation.text
			: undefined;

	return {
		sourceLanguage,
		targetLanguage,
		targetDisplayLanguage: sourceIsNative
			? primaryTargetLanguage
			: sourceLanguage,
		sourceIsNative,
		cachedText,
	};
}

function readyTranslation(
	plan: TranslationPlan,
	text: string,
	originalText: string,
): TranslationState {
	return {
		status: "ready",
		targetText: plan.sourceIsNative ? text : originalText,
		nativeText: plan.sourceIsNative ? originalText : text,
	};
}

function sourceName(source: LibraryEntry["source"]) {
	switch (source) {
		case "listen":
			return "Listen";
		case "look":
			return "Look";
		case "talk":
			return "Talk";
		default:
			return "Add";
	}
}

function sourceIcon(source: LibraryEntry["source"]) {
	switch (source) {
		case "listen":
			return {
				ios: "waveform",
				android: "graphic_eq",
				web: "graphic_eq",
			} as const;
		case "look":
			return {
				ios: "viewfinder",
				android: "document_scanner",
				web: "document_scanner",
			} as const;
		case "talk":
			return {
				ios: "bubble.left",
				android: "chat_bubble",
				web: "chat_bubble",
			} as const;
		default:
			return { ios: "plus", android: "add", web: "add" } as const;
	}
}

export default function LibraryPage() {
	const player = useAudioPlayer(null);
	const playerStatus = useAudioPlayerStatus(player);
	const [entries, setEntries] = useState<LibraryEntry[]>([]);
	const [languages, setLanguages] = useState<UserLanguages>({
		nativeLanguage: [],
		targetLanguage: [],
	});
	const [userId, setUserId] = useState<string | null>(null);
	const [translations, setTranslations] = useState<
		Record<string, TranslationState>
	>({});
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [audioLoadingKey, setAudioLoadingKey] = useState<string | null>(null);
	const [playingKey, setPlayingKey] = useState<string | null>(null);
	const [recordingUrls, setRecordingUrls] = useState<Record<string, string>>(
		{},
	);
	const [audioErrors, setAudioErrors] = useState<Record<string, string>>({});
	const [deletingKeys, setDeletingKeys] = useState<Set<string>>(new Set());
	const [searchText, setSearchText] = useState("");
	const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
	const [targetLanguageFilter, setTargetLanguageFilter] =
		useState<TargetLanguageFilter>("all");
	const [filterOpen, setFilterOpen] = useState(false);
	const [retry, setRetry] = useState(0);
	const attemptedTranslations = useRef(new Set<string>());
	const deletingKeysRef = useRef(new Set<string>());
	const mounted = useRef(false);

	useEffect(() => {
		mounted.current = true;
		void setAudioModeAsync({ playsInSilentMode: true }).catch((error) => {
			console.error("Could not configure audio playback", error);
		});
		return () => {
			mounted.current = false;
			player.pause();
		};
	}, [player]);

	useFocusEffect(
		useCallback(() => {
			let active = true;
			setLoading(true);
			setLoadError(null);
			void ensureUser()
				.then(async (user) => {
					const [nextEntries, nextLanguages] = await Promise.all([
						loadLibraryEntries(user.uid),
						loadUserLanguages(user.uid),
					]);
					if (!active) return;
					setUserId(user.uid);
					setEntries(nextEntries);
					setLanguages(nextLanguages);
				})
				.catch((error) => {
					console.error("Could not load library", error);
					if (active)
						setLoadError(
							error instanceof Error
								? error.message
								: "Could not load your saved encounters.",
						);
				})
				.finally(() => {
					if (active) setLoading(false);
				});
			return () => {
				active = false;
				player.pause();
			};
		}, [player, retry]),
	);

	useEffect(() => {
		if (!userId) return;

		for (const entry of entries) {
			const plan = translationPlan(entry, languages);
			if (!plan || plan.sourceLanguage === plan.targetLanguage) continue;

			const key = `${entry.key}:${plan.sourceLanguage}:${plan.targetLanguage}`;
			const cachedText = plan.cachedText;
			if (cachedText !== undefined) {
				attemptedTranslations.current.add(key);
				setTranslations((current) =>
					current[key]?.status === "ready"
						? current
						: {
								...current,
								[key]: readyTranslation(
									plan,
									cachedText,
									entry.text,
								),
							},
				);
				continue;
			}
			if (attemptedTranslations.current.has(key)) continue;

			attemptedTranslations.current.add(key);
			setTranslations((current) => ({
				...current,
				[key]: { status: "loading" },
			}));
			void translateText(
				entry.text,
				plan.sourceLanguage,
				plan.targetLanguage,
			)
				.then(async (translatedText) => {
					if (!mounted.current) return;
					setTranslations((current) => ({
						...current,
						[key]: readyTranslation(
							plan,
							translatedText,
							entry.text,
						),
					}));
					try {
						await saveLibraryEntryTranslation(userId, entry, {
							text: translatedText,
							sourceLanguage: plan.sourceLanguage,
							targetLanguage: plan.targetLanguage,
						});
					} catch (error) {
						console.error(
							"Could not cache library translation",
							error,
						);
					}
				})
				.catch((error) => {
					console.error("Could not translate library entry", error);
					if (mounted.current) {
						setTranslations((current) => ({
							...current,
							[key]: {
								status: "error",
								message:
									error instanceof Error
										? error.message
										: "Translation failed.",
							},
						}));
					}
				});
		}
	}, [entries, languages, userId]);

	useEffect(() => {
		if (playerStatus.didJustFinish) setPlayingKey(null);
	}, [playerStatus.didJustFinish]);

	useEffect(() => {
		if (Platform.OS !== "web") return;

		let active = true;
		setRecordingUrls({});
		setAudioErrors({});
		for (const entry of entries) {
			if (entry.source !== "listen" || !entry.storagePath) continue;

			void getDownloadURL(ref(storage, entry.storagePath))
				.then((url) => {
					if (!active) return;
					setRecordingUrls((current) => ({
						...current,
						[entry.key]: url,
					}));
				})
				.catch((error) => {
					console.error("Could not load saved recording URL", error);
					if (!active) return;
					setAudioErrors((current) => ({
						...current,
						[entry.key]:
							error instanceof Error
								? error.message
								: "Could not load this recording.",
					}));
				});
		}

		return () => {
			active = false;
		};
	}, [entries]);

	useEffect(() => {
		if (!playerStatus.error || !playingKey) return;

		console.error("Could not play saved recording", playerStatus.error);
		setAudioErrors((current) => ({
			...current,
			[playingKey]: playerStatus.error ?? "Could not play this recording.",
		}));
		setPlayingKey(null);
	}, [playerStatus.error, playingKey]);

	useEffect(() => {
		if (
			targetLanguageFilter !== "all" &&
			!languages.targetLanguage.includes(targetLanguageFilter)
		) {
			setTargetLanguageFilter("all");
		}
	}, [languages.targetLanguage, targetLanguageFilter]);

	const normalizedSearch = searchText.trim().toLocaleLowerCase();
	const visibleEntries = entries.filter((entry) => {
		if (sourceFilter !== "all" && entry.source !== sourceFilter)
			return false;
		if (targetLanguageFilter !== "all") {
			const targetLanguage = translationPlan(
				entry,
				languages,
			)?.targetDisplayLanguage;
			if (targetLanguage !== targetLanguageFilter) return false;
		}
		if (!normalizedSearch) return true;

		const plan = translationPlan(entry, languages);
		const translationKey = plan
			? `${entry.key}:${plan.sourceLanguage}:${plan.targetLanguage}`
			: null;
		const translation = translationKey
			? translations[translationKey]
			: undefined;
		const searchableTexts = [
			entry.text,
			plan?.cachedText,
			...(translation?.status === "ready"
				? [translation.targetText, translation.nativeText]
				: []),
		];
		return searchableTexts.some((text) =>
			text?.toLocaleLowerCase().includes(normalizedSearch),
		);
	});

	async function playRecording(entry: LibraryEntry) {
		if (!entry.storagePath) return;
		if (playingKey === entry.key) {
			if (playerStatus.playing) player.pause();
			else player.play();
			return;
		}

		const cachedUrl = recordingUrls[entry.key];
		if (Platform.OS === "web" && cachedUrl) {
			setAudioErrors((current) => {
				const next = { ...current };
				delete next[entry.key];
				return next;
			});
			player.replace(cachedUrl);
			player.play();
			setPlayingKey(entry.key);
			return;
		}

		setAudioErrors((current) => {
			const next = { ...current };
			delete next[entry.key];
			return next;
		});
		setAudioLoadingKey(entry.key);
		try {
			const url = await getDownloadURL(ref(storage, entry.storagePath));
			if (Platform.OS === "web") {
				setRecordingUrls((current) => ({
					...current,
					[entry.key]: url,
				}));
				return;
			}
			player.replace(url);
			player.play();
			setPlayingKey(entry.key);
		} catch (error) {
			console.error("Could not play saved recording", error);
			setAudioErrors((current) => ({
				...current,
				[entry.key]:
					error instanceof Error
						? error.message
						: "Could not play this recording.",
			}));
		} finally {
			setAudioLoadingKey(null);
		}
	}

	async function deleteEntry(entry: LibraryEntry) {
		if (deletingKeysRef.current.has(entry.key)) return;
		deletingKeysRef.current.add(entry.key);
		setDeletingKeys((current) => new Set(current).add(entry.key));

		try {
			if (!userId)
				throw new Error("Your account is not ready. Try again.");
			await removeLibraryEntry(userId, entry);
			setEntries((current) =>
				current.filter((candidate) => candidate.key !== entry.key),
			);
			if (playingKey === entry.key) {
				player.pause();
				setPlayingKey(null);
			}
		} catch (error) {
			console.error("Could not delete library entry", error);
			Alert.alert(
				"Could not delete encounter",
				error instanceof Error ? error.message : "Please try again.",
			);
		} finally {
			deletingKeysRef.current.delete(entry.key);
			setDeletingKeys((current) => {
				const next = new Set(current);
				next.delete(entry.key);
				return next;
			});
		}
	}

	return (
		<SafeAreaView style={styles.safeArea}>
			<View style={styles.toolbar}>
				<View style={styles.searchBox}>
					<SymbolView
						name={{
							ios: "magnifyingglass",
							android: "search",
							web: "search",
						}}
						size={20}
						tintColor="#737373"
						style={styles.searchIcon}
					/>
					<TextInput
						accessibilityLabel="Search encounters by target or native language"
						autoCapitalize="none"
						autoCorrect={false}
						onChangeText={setSearchText}
						// placeholder="Search encounters"
						// placeholderTextColor="#737373"
						returnKeyType="search"
						style={styles.searchInput}
						value={searchText}
					/>
					{searchText ? (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel="Clear search"
							onPress={() => setSearchText("")}
							style={styles.clearSearchButton}
						>
							<SymbolView
								name={{
									ios: "xmark.circle.fill",
									android: "cancel",
									web: "cancel",
								}}
								size={18}
								tintColor="#737373"
								style={styles.clearSearchIcon}
							/>
						</Pressable>
					) : null}
				</View>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel="Filter library entries"
					onPress={() => setFilterOpen(true)}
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
					{sourceFilter !== "all" ||
					targetLanguageFilter !== "all" ? (
						<View style={styles.filterIndicator} />
					) : null}
				</Pressable>
			</View>
			<ScrollView contentContainerStyle={styles.content}>
				{!languages.nativeLanguage.length ||
				!languages.targetLanguage.length ? (
					<Text style={styles.languageHint}>
						Choose native and target languages in Settings to see
						translations.
					</Text>
				) : null}
				{loading ? (
					<ActivityIndicator color="#262626" style={styles.loader} />
				) : null}
				{loadError ? (
					<View style={styles.emptyState}>
						<Text style={styles.errorText}>{loadError}</Text>
						<Pressable
							accessibilityRole="button"
							onPress={() => setRetry((current) => current + 1)}
							style={({ pressed }) => [
								styles.retryButton,
								pressed && styles.pressed,
							]}
						>
							<Text style={styles.retryText}>Try again</Text>
						</Pressable>
					</View>
				) : null}
				{!loading && !loadError && entries.length === 0 ? (
					<Text style={styles.emptyText}>
						Saved encounters will appear here.
					</Text>
				) : null}
				{!loading &&
				!loadError &&
				entries.length > 0 &&
				visibleEntries.length === 0 ? (
					<Text style={styles.emptyText}>
						No encounters match your search or filter.
					</Text>
				) : null}
				{visibleEntries.map((entry) => {
					const plan = translationPlan(entry, languages);
					const translationKey = plan
						? `${entry.key}:${plan.sourceLanguage}:${plan.targetLanguage}`
						: null;
					const translation = translationKey
						? translations[translationKey]
						: undefined;
					const targetText =
						translation?.status === "ready"
							? translation.targetText
							: plan?.sourceIsNative
								? translation?.status === "error"
									? `Translation failed: ${translation.message}`
									: "Translating..."
								: entry.text;
					const nativeText =
						translation?.status === "ready"
							? translation.nativeText
							: plan?.sourceIsNative
								? entry.text
								: translation?.status === "error"
									? `Translation failed: ${translation.message}`
									: "Translating...";
					const showTranslation = Boolean(
						plan && plan.sourceLanguage !== plan.targetLanguage,
					);
					const targetLanguage =
						plan?.targetDisplayLanguage ?? entry.language;

					return (
						<ReanimatedSwipeable
							key={entry.key}
							enabled={!deletingKeys.has(entry.key)}
							friction={0.8}
							rightThreshold={64}
							overshootRight={false}
							containerStyle={styles.swipeable}
							renderRightActions={() => (
								<View style={styles.deleteAction}>
									<SymbolView
										name={{
											ios: "trash",
											android: "delete",
											web: "delete",
										}}
										size={21}
										tintColor="#FFFFFF"
										style={styles.deleteIcon}
									/>
								</View>
							)}
							onSwipeableOpen={(direction) => {
								if (direction === SwipeDirection.LEFT) {
									void deleteEntry(entry);
								}
							}}
						>
							<View style={styles.card}>
								{targetLanguage || entry.createdAt > 0 ? (
									<View style={styles.cardHeader}>
										{targetLanguage ? (
											<LanguageCodeChip
												code={targetLanguage}
											/>
										) : null}
										{entry.createdAt > 0 ? (
											<Text style={styles.date}>
												{new Date(
													entry.createdAt,
												).toLocaleDateString()}
											</Text>
										) : null}
									</View>
								) : null}
								{entry.source === "talk" ? (
									<Text style={styles.contact}>
										{entry.direction === "inbound"
											? "From"
											: "To"}{" "}
										{entry.contactName ?? "contact"}
									</Text>
								) : null}
								<Text style={styles.targetText}>
									{targetText}
								</Text>
								{showTranslation && plan ? (
									<>
										<Text style={styles.translationText}>
											{nativeText}
										</Text>
									</>
								) : null}
								{!plan &&
								languages.nativeLanguage.length &&
								languages.targetLanguage.length ? (
									<Text style={styles.languageHint}>
										Set a language for this encounter to
										translate it.
									</Text>
								) : null}
								{entry.source === "listen" &&
								entry.storagePath ? (
									<View style={styles.audioContainer}>
										<Pressable
											accessibilityRole="button"
											accessibilityLabel={
												playingKey === entry.key &&
												playerStatus.playing
													? "Pause recording"
													: playingKey === entry.key
														? "Resume recording"
														: recordingUrls[entry.key]
															? "Play recording"
															: audioErrors[entry.key]
																? "Retry loading recording"
																: "Preparing recording"
											}
											disabled={
												audioLoadingKey === entry.key ||
												(Platform.OS === "web" &&
													!recordingUrls[entry.key] &&
													!audioErrors[entry.key])
											}
											onPress={() =>
												void playRecording(entry)
											}
											style={({ pressed }) => [
												styles.playButton,
												pressed && styles.pressed,
												audioLoadingKey === entry.key &&
													styles.disabledButton,
											]}
										>
											<Text style={styles.playButtonText}>
												{audioLoadingKey === entry.key
													? "Loading audio..."
													: Platform.OS === "web" &&
															!recordingUrls[entry.key]
														? audioErrors[entry.key]
															? "Retry audio"
															: "Preparing audio..."
													: playingKey === entry.key
														? playerStatus.playing
															? "Pause audio"
															: "Resume audio"
														: "Play audio"}
											</Text>
										</Pressable>
										{audioErrors[entry.key] ? (
											<Text style={styles.errorText}>
												{audioErrors[entry.key]}
											</Text>
										) : null}
									</View>
								) : null}
								<View style={styles.cardFooter}>
									<View style={styles.cardFooterSpacer} />
									<View
										accessible
										accessibilityRole="image"
										accessibilityLabel={`${sourceName(entry.source)} encounter`}
										style={styles.sourceIconContainer}
									>
										<SymbolView
											name={sourceIcon(entry.source)}
											size={22}
											tintColor="#262626"
											style={styles.sourceIcon}
										/>
									</View>
								</View>
							</View>
						</ReanimatedSwipeable>
					);
				})}
			</ScrollView>
			<Modal
				visible={filterOpen}
				transparent
				animationType="fade"
				onRequestClose={() => setFilterOpen(false)}
			>
				<View style={styles.modalBackdrop}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel="Close source filters"
						onPress={() => setFilterOpen(false)}
						style={StyleSheet.absoluteFill}
					/>
					<View style={styles.filterMenu}>
						<ScrollView
							style={styles.filterMenuScroll}
							showsVerticalScrollIndicator
						>
							<Text style={styles.filterTitle}>
								Filter by source
							</Text>
							{(
								[
									"all",
									"add",
									"listen",
									"look",
									"talk",
								] as const
							).map((filter) => {
								const selected = sourceFilter === filter;
								return (
									<Pressable
										key={filter}
										accessibilityRole="button"
										accessibilityState={{ selected }}
										onPress={() => {
											setSourceFilter(filter);
											setFilterOpen(false);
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
											{filter === "all"
												? "All sources"
												: sourceName(filter)}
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
												style={styles.filterCheckIcon}
											/>
										) : null}
									</Pressable>
								);
							})}
							<Text style={styles.filterTitle}>
								Filter by target language
							</Text>
							{(
								["all", ...languages.targetLanguage] as const
							).map((language) => {
								const selected =
									targetLanguageFilter === language;
								return (
									<Pressable
										key={language}
										accessibilityRole="button"
										accessibilityState={{ selected }}
										onPress={() => {
											setTargetLanguageFilter(language);
											setFilterOpen(false);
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
											{language === "all"
												? "All target languages"
												: languageName(language)}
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
												style={styles.filterCheckIcon}
											/>
										) : null}
									</Pressable>
								);
							})}
						</ScrollView>
					</View>
				</View>
			</Modal>
		</SafeAreaView>
	);
}

const styles = StyleSheet.create({
	safeArea: { flex: 1, backgroundColor: "#FFFFFF" },
	toolbar: {
		flexDirection: "row",
		alignItems: "center",
		gap: 10,
		paddingHorizontal: 20,
		paddingVertical: 12,
	},
	searchBox: {
		flex: 1,
		minHeight: 46,
		flexDirection: "row",
		alignItems: "center",
		borderRadius: 14,
		backgroundColor: "#F0F0F0",
		paddingHorizontal: 12,
	},
	searchIcon: { width: 20, height: 20 },
	searchInput: {
		flex: 1,
		minWidth: 0,
		color: "#262626",
		fontSize: 15,
		paddingHorizontal: 9,
		paddingVertical: 10,
	},
	clearSearchButton: { padding: 4 },
	clearSearchIcon: { width: 18, height: 18 },
	filterButton: {
		width: 46,
		height: 46,
		alignItems: "center",
		justifyContent: "center",
		// borderRadius: 14,
		// borderWidth: 1,
		// borderColor: "#E5E5E5",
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
	content: {
		paddingHorizontal: 20,
		paddingTop: 8,
		paddingBottom: 40,
		gap: 12,
	},
	loader: { marginVertical: 24 },
	emptyState: { alignItems: "center", paddingVertical: 36, gap: 12 },
	emptyText: {
		color: "#737373",
		fontSize: 15,
		paddingVertical: 36,
		textAlign: "center",
	},
	errorText: { color: "#B91C1C", fontSize: 13, lineHeight: 18 },
	languageHint: { color: "#737373", fontSize: 13, lineHeight: 18 },
	retryButton: {
		backgroundColor: "#262626",
		borderRadius: 10,
		paddingHorizontal: 16,
		paddingVertical: 10,
	},
	retryText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
	card: {
		borderWidth: 1,
		borderColor: "#E5E5E5",
		borderRadius: 16,
		backgroundColor: "#FFFFFF",
		padding: 16,
		gap: 6,
	},
	swipeable: { borderRadius: 16, overflow: "hidden" },
	deleteAction: {
		width: 100,
		alignItems: "center",
		justifyContent: "center",
		backgroundColor: "#B91C1C",
	},
	deleteIcon: { width: 21, height: 21 },
	cardHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		marginBottom: 2,
	},
	cardFooter: {
		flexDirection: "row",
		alignItems: "center",
	},
	cardFooterSpacer: { flex: 1 },
	sourceIconContainer: {
		width: 22,
		height: 22,
		alignItems: "center",
		justifyContent: "center",
	},
	sourceIcon: { width: 22, height: 22 },
	date: { color: "#A3A3A3", fontSize: 12 },
	contact: { color: "#525252", fontSize: 13, fontWeight: "600" },
	targetText: {
		color: "#262626",
		fontSize: 20,
		fontWeight: "600",
		lineHeight: 26,
	},
	translationText: { color: "#525252", fontSize: 15, lineHeight: 21 },
	audioContainer: { alignItems: "flex-start", gap: 6, marginTop: 6 },
	playButton: {
		backgroundColor: "#262626",
		borderRadius: 10,
		paddingHorizontal: 14,
		paddingVertical: 10,
	},
	playButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "600" },
	disabledButton: { opacity: 0.6 },
	pressed: { opacity: 0.75 },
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
});
