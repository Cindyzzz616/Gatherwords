import { addDoc, collection } from "firebase/firestore";
import { db } from "./firebaseConfig";
import type { LanguageCode } from "./languages";
import type { MessageTranslation } from "./messages";

export async function addUserEncounter(
  userId: string,
  language: LanguageCode,
  text: string,
  translation?: MessageTranslation,
) {
  const trimmedText = text.trim();
  if (!trimmedText) return;

  await addDoc(collection(db, "users", userId, "encounters"), {
    language,
    source: "add",
    text: trimmedText,
    createdAt: Date.now(),
    ...(translation ? { translation } : {}),
  });
}

export async function addListenEncounter(
  userId: string,
  language: LanguageCode,
  text: string,
  storagePath: string,
  translation?: MessageTranslation,
) {
  const trimmedText = text.trim();
  if (!trimmedText) return;

  await addDoc(collection(db, "users", userId, "encounters"), {
    language,
    source: "listen",
    storagePath,
    text: trimmedText,
    createdAt: Date.now(),
    ...(translation ? { translation } : {}),
  });
}

export async function addLookEncounter(
  userId: string,
  language: LanguageCode,
  text: string,
  translation?: MessageTranslation,
) {
  const trimmedText = text.trim();
  if (!trimmedText) return;

  await addDoc(collection(db, "users", userId, "encounters"), {
    language,
    source: "look",
    storagePath: "",
    text: trimmedText,
    createdAt: Date.now(),
    ...(translation ? { translation } : {}),
  });
}
