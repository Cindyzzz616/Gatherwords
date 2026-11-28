import { FirebaseError } from "firebase/app";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  updateDoc,
} from "firebase/firestore";
import { deleteObject, ref as storageRef } from "firebase/storage";

import { db, storage } from "./firebaseConfig";
import { parseLanguageCode, type LanguageCode } from "./languages";
import type { MessageTranslation } from "./messages";

export type LibraryEntrySource = "add" | "listen" | "look" | "talk";

export type LibraryEntry = {
  key: string;
  id: string;
  source: LibraryEntrySource;
  text: string;
  language: LanguageCode | null;
  createdAt: number;
  storagePath: string | null;
  translation?: MessageTranslation;
  contactId?: string;
  contactName?: string;
  direction?: "inbound" | "outbound";
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function parseTranslation(value: unknown): MessageTranslation | undefined {
  if (!isRecord(value)) return undefined;

  const sourceLanguage = parseLanguageCode(value.sourceLanguage);
  const targetLanguage = parseLanguageCode(value.targetLanguage);
  if (!sourceLanguage || !targetLanguage || typeof value.text !== "string") return undefined;

  return { text: value.text, sourceLanguage, targetLanguage };
}

function parseCreatedAt(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!isRecord(value) || typeof value.toMillis !== "function") return 0;
  const timestamp = value.toMillis.call(value);
  return typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : 0;
}

export async function loadLibraryEntries(userId: string): Promise<LibraryEntry[]> {
  const userPath = ["users", userId] as const;
  const [encountersSnapshot, contactsSnapshot] = await Promise.all([
    getDocs(collection(db, ...userPath, "encounters")),
    getDocs(collection(db, ...userPath, "contacts")),
  ]);

  const encounterEntries = encountersSnapshot.docs.flatMap((snapshot): LibraryEntry[] => {
    const data = snapshot.data();
    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (!text) return [];

    const source: LibraryEntrySource =
      data.source === "listen" || data.source === "look" || data.source === "talk" ? data.source : "add";

    return [{
      key: `encounter:${snapshot.id}`,
      id: snapshot.id,
      source,
      text,
      language: parseLanguageCode(data.language),
      createdAt: parseCreatedAt(data.createdAt),
      storagePath: typeof data.storagePath === "string" && data.storagePath ? data.storagePath : null,
      translation: parseTranslation(data.translation),
    }];
  });

  const messagesByContact = await Promise.all(contactsSnapshot.docs.map(async (contact) => {
    const contactData = contact.data();
    const contactName =
      typeof contactData.name === "string" && contactData.name.trim()
        ? contactData.name.trim()
        : typeof contactData.phoneNumber === "string"
          ? contactData.phoneNumber
          : "Unknown contact";
    const messagesSnapshot = await getDocs(collection(db, ...userPath, "contacts", contact.id, "messages"));

    return messagesSnapshot.docs.flatMap((message): LibraryEntry[] => {
      const data = message.data();
      const text = typeof data.text === "string" ? data.text.trim() : "";
      if (!text || data.status === "failed" || data.savedToLibrary !== true) return [];

      const direction = data.direction === "outbound" ? "outbound" : "inbound";
      return [{
        key: `talk:${contact.id}:${message.id}`,
        id: message.id,
        source: "talk",
        text,
        language:
          parseLanguageCode(data.language) ??
          (direction === "inbound"
            ? parseLanguageCode(data.translation?.sourceLanguage) ??
              parseLanguageCode(contactData.inboundLanguage)
            : null),
        createdAt: parseCreatedAt(data.createdAt),
        storagePath: null,
        translation: parseTranslation(data.translation),
        contactId: contact.id,
        contactName,
        direction,
      }];
    });
  }));

  return [...encounterEntries, ...messagesByContact.flat()]
    .sort((first, second) => second.createdAt - first.createdAt || first.key.localeCompare(second.key));
}

export async function saveLibraryEntryTranslation(
  userId: string,
  entry: LibraryEntry,
  translation: MessageTranslation,
) {
  const entryRef =
    entry.source === "talk"
      ? entry.contactId
        ? doc(db, "users", userId, "contacts", entry.contactId, "messages", entry.id)
        : null
      : doc(db, "users", userId, "encounters", entry.id);

  if (!entryRef) throw new Error("The contact for this message is unavailable.");
  await updateDoc(entryRef, { translation });
}

export async function removeLibraryEntry(userId: string, entry: LibraryEntry) {
  if (entry.source === "talk") {
    if (!entry.contactId) {
      throw new Error("The contact for this message is unavailable.");
    }
    await updateDoc(
      doc(db, "users", userId, "contacts", entry.contactId, "messages", entry.id),
      { savedToLibrary: false },
    );
    return;
  }

  if (entry.storagePath) {
    try {
      await deleteObject(storageRef(storage, entry.storagePath));
    } catch (error) {
      if (!(error instanceof FirebaseError) || error.code !== "storage/object-not-found") {
        throw error;
      }
    }
  }

  await deleteDoc(doc(db, "users", userId, "encounters", entry.id));
}
