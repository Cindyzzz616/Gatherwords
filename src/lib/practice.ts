import { ensureUser } from "./ensureUser";
import { loadLibraryEntries, type LibraryEntry } from "./library";
import { LANGUAGES, type LanguageCode, type UserLanguages } from "./languages";
import { loadUserLanguages } from "./userLanguages";

export type ActivityKind = "mcq" | "flashcard" | "fillintheblank";

export type PracticePair = {
  key: string;
  targetText: string;
  nativeText: string;
  targetLanguage: LanguageCode;
  nativeLanguage: LanguageCode;
};

export type PracticeActivity = {
  kind: ActivityKind;
  prompt: string;
  answer: string;
  explanation: string;
  choices: string[];
  fillBlankKey?: string;
  promptLanguage: LanguageCode;
  answerLanguage?: string;
  hint?: string;
};

const randomItem = <T,>(items: T[]) =>
  items[Math.floor(Math.random() * items.length)];

function shuffled<T>(items: T[]) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function normalized(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function languageName(code: LanguageCode) {
  return LANGUAGES.find((language) => language.code === code)?.label ?? code;
}

function translationFor(entry: LibraryEntry, languages: UserLanguages) {
  const primaryTargetLanguage = languages.targetLanguage[0];
  const primaryNativeLanguage = languages.nativeLanguage[0];
  if (!primaryTargetLanguage || !primaryNativeLanguage || !entry.translation) {
    return null;
  }

  const sourceLanguage = entry.language ?? primaryTargetLanguage;
  const sourceIsNative =
    entry.language !== null &&
    languages.nativeLanguage.includes(sourceLanguage) &&
    !languages.targetLanguage.includes(sourceLanguage);
  const targetLanguage = sourceIsNative
    ? primaryTargetLanguage
    : sourceLanguage;
  const nativeLanguage = sourceIsNative
    ? sourceLanguage
    : primaryNativeLanguage;
  const expectedTranslationLanguage = sourceIsNative
    ? targetLanguage
    : nativeLanguage;
  const translation = entry.translation;

  if (
    translation.sourceLanguage !== sourceLanguage ||
    translation.targetLanguage !== expectedTranslationLanguage
  ) {
    return null;
  }

  const pair: PracticePair = sourceIsNative
    ? {
        key: entry.key,
        targetText: translation.text,
        nativeText: entry.text,
        targetLanguage,
        nativeLanguage,
      }
    : {
        key: entry.key,
        targetText: entry.text,
        nativeText: translation.text,
        targetLanguage,
        nativeLanguage,
      };

  if (!pair.targetText.trim() || !pair.nativeText.trim()) return null;
  return pair;
}

export function buildPracticePairs(
  entries: LibraryEntry[],
  languages: UserLanguages,
) {
  const pairs = entries.flatMap((entry) => {
    const pair = translationFor(entry, languages);
    return pair ? [pair] : [];
  });
  const seen = new Set<string>();

  return pairs.filter((pair) => {
    const key = `${normalized(pair.targetText)}\u0000${normalized(pair.nativeText)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function loadPracticePairs() {
  const user = await ensureUser();
  const [entries, languages] = await Promise.all([
    loadLibraryEntries(user.uid),
    loadUserLanguages(user.uid),
  ]);
  return buildPracticePairs(entries, languages);
}

type Direction = "target-to-native" | "native-to-target";

function answerFor(pair: PracticePair, direction: Direction) {
  return direction === "target-to-native" ? pair.nativeText : pair.targetText;
}

function promptFor(pair: PracticePair, direction: Direction) {
  return direction === "target-to-native" ? pair.targetText : pair.nativeText;
}

function promptLanguageFor(pair: PracticePair, direction: Direction): LanguageCode {
  return direction === "target-to-native"
    ? pair.targetLanguage
    : pair.nativeLanguage;
}

function answerLanguageFor(pair: PracticePair, direction: Direction) {
  return languageName(
    direction === "target-to-native"
      ? pair.nativeLanguage
      : pair.targetLanguage,
  );
}

function distractorsFor(
  pairs: PracticePair[],
  pair: PracticePair,
  direction: Direction,
) {
  const prompt = normalized(promptFor(pair, direction));
  const answer = normalized(answerFor(pair, direction));
  return Array.from(
    new Map(
      pairs
        .filter(
          (other) =>
            other.key !== pair.key &&
            other.targetLanguage === pair.targetLanguage &&
            other.nativeLanguage === pair.nativeLanguage &&
            normalized(promptFor(other, direction)) !== prompt,
        )
        .map(
          (other) =>
            [
              normalized(answerFor(other, direction)),
              answerFor(other, direction),
            ] as const,
        ),
    ).values(),
  ).filter((option) => normalized(option) !== answer);
}

function eligibleMultipleChoicePairs(
  pairs: PracticePair[],
  direction: Direction,
) {
  return pairs.filter(
    (pair) => distractorsFor(pairs, pair, direction).length >= 3,
  );
}

function createMultipleChoice(
  pairs: PracticePair[],
  direction: Direction,
): PracticeActivity | null {
  const eligiblePairs = eligibleMultipleChoicePairs(pairs, direction);
  if (!eligiblePairs.length) return null;

  const pair = randomItem(eligiblePairs);
  const answer = answerFor(pair, direction);
  const distractors = distractorsFor(pairs, pair, direction);

  return {
    kind: "mcq",
    prompt: promptFor(pair, direction),
    promptLanguage: promptLanguageFor(pair, direction),
    answer,
    explanation: "",
    choices: shuffled([answer, ...shuffled(distractors).slice(0, 3)]),
  };
}

export function canCreateMultipleChoice(pairs: PracticePair[]) {
  return (["target-to-native", "native-to-target"] as const).some(
    (direction) => eligibleMultipleChoicePairs(pairs, direction).length > 0,
  );
}

function createFlashcard(pairs: PracticePair[]): PracticeActivity | null {
  if (!pairs.length) return null;
  const pair = randomItem(pairs);
  const direction: Direction =
    Math.random() < 0.5 ? "target-to-native" : "native-to-target";

  return {
    kind: "flashcard",
    prompt: promptFor(pair, direction),
    answer: answerFor(pair, direction),
    explanation: "",
    choices: [],
    promptLanguage: promptLanguageFor(pair, direction),
    answerLanguage: answerLanguageFor(pair, direction),
  };
}

type WordMatch = { text: string; index: number };

function findWords(text: string): WordMatch[] {
  return Array.from(text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)).flatMap(
    (match) =>
      typeof match.index === "number"
        ? [{ text: match[0], index: match.index }]
        : [],
  );
}

function canFillText(text: string) {
  return findWords(text).length > 0;
}

function createFillActivity(
  pairs: PracticePair[],
  usedBlankKeys: ReadonlySet<string>,
): PracticeActivity | null {
  const candidates = shuffled(pairs.filter((pair) => canFillText(pair.targetText)));

  for (const pair of candidates) {
    const text = pair.targetText;
    const words = findWords(text);
    const promptLanguage = pair.targetLanguage;

    if (words.length > 1) {
      const word = randomItem(
        words.filter(
          (candidate) =>
            !usedBlankKeys.has(
              JSON.stringify([pair.key, "word", candidate.index]),
            ),
        ),
      );
      if (!word) continue;
      const fillBlankKey = JSON.stringify([pair.key, "word", word.index]);
      return {
        kind: "fillintheblank",
        prompt: `${text.slice(0, word.index)}____${text.slice(word.index + word.text.length)}`,
        answer: word.text,
        explanation: "",
        choices: [],
        promptLanguage,
        fillBlankKey,
        hint: `${languageName(pair.nativeLanguage)} translation: ${pair.nativeText}`,
      };
    }

    const word = words[0];
    const letters = Array.from(word.text);
    const availableIndices = letters
      .map((_, index) => index)
      .filter(
        (index) =>
          !usedBlankKeys.has(
            JSON.stringify([pair.key, "letter", index]),
          ),
      );
    if (!availableIndices.length) continue;
    const hiddenIndex = randomItem(availableIndices);
    const answer = letters[hiddenIndex];
    if (answer === undefined) continue;
    const fillBlankKey = JSON.stringify([pair.key, "letter", hiddenIndex]);
    const maskedWord = letters
      .map((letter, index) => (index === hiddenIndex ? "_" : letter))
      .join("");

    return {
      kind: "fillintheblank",
      prompt: `${text.slice(0, word.index)}${maskedWord}${text.slice(word.index + word.text.length)}`,
      answer,
      explanation: "",
      choices: [],
      promptLanguage,
      fillBlankKey,
    };
  }

  return null;
}

export function availableActivityKinds(pairs: PracticePair[]): ActivityKind[] {
  const kinds: ActivityKind[] = [];
  if (canCreateMultipleChoice(pairs)) kinds.push("mcq");
  if (pairs.length) kinds.push("flashcard");
  if (
    pairs.some(
      (pair) => canFillText(pair.targetText),
    )
  ) {
    kinds.push("fillintheblank");
  }
  return kinds;
}

export function createPracticeActivity(
  pairs: PracticePair[],
  kind: ActivityKind,
  usedFillBlankKeys: ReadonlySet<string> = new Set(),
): PracticeActivity | null {
  if (kind === "mcq") {
    const directions = shuffled<Direction>([
      "target-to-native",
      "native-to-target",
    ]);
    return (
      directions
        .map((direction) => createMultipleChoice(pairs, direction))
        .find((activity) => activity !== null) ?? null
    );
  }
  if (kind === "flashcard") return createFlashcard(pairs);
  return createFillActivity(pairs, usedFillBlankKeys);
}
