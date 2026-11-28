import { addDoc, collection, doc, onSnapshot, orderBy, query, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";

import { db } from "./firebaseConfig";
import { auth } from "./firebaseAuth";
import { parseLanguageCode, type LanguageCode } from "./languages";

export type MessageTranslation = {
  text: string;
  sourceLanguage: LanguageCode;
  targetLanguage: LanguageCode;
};

export type ConversationMessage = {
  id: string;
  text: string;
  direction: "inbound" | "outbound";
  language: LanguageCode | null;
  status: "sent" | "failed";
  createdAt: number;
  savedToLibrary: boolean;
  translation?: MessageTranslation;
};

export function subscribeToContactMessages(
  userId: string,
  contactId: string,
  onChange: (messages: ConversationMessage[]) => void,
) {
  const messagesQuery = query(
    collection(db, "users", userId, "contacts", contactId, "messages"),
    orderBy("createdAt", "asc"),
  );

  return onSnapshot(messagesQuery, (snapshot) => {
    onChange(snapshot.docs.map((message) => {
      const data = message.data();
      const sourceLanguage = parseLanguageCode(data.translation?.sourceLanguage);
      const targetLanguage = parseLanguageCode(data.translation?.targetLanguage);
      return {
        id: message.id,
        text: typeof data.text === "string" ? data.text : "",
        direction: data.direction === "inbound" ? "inbound" : "outbound",
        language: parseLanguageCode(data.language) ?? sourceLanguage,
        status: data.status === "failed" ? "failed" : "sent",
        createdAt: typeof data.createdAt === "number" ? data.createdAt : 0,
        savedToLibrary: data.savedToLibrary === true,
        translation:
          sourceLanguage && targetLanguage && typeof data.translation?.text === "string"
            ? { text: data.translation.text, sourceLanguage, targetLanguage }
            : undefined,
      };
    }));
  });
}

export async function saveMessageTranslation(
  userId: string,
  contactId: string,
  messageId: string,
  translation: MessageTranslation,
) {
  await updateDoc(
    doc(db, "users", userId, "contacts", contactId, "messages", messageId),
    { translation, language: translation.sourceLanguage },
  );
}

export async function setMissingInboundMessageLanguages(
  userId: string,
  contactId: string,
  messages: ConversationMessage[],
  language: LanguageCode,
) {
  const unlabeledMessages = messages.filter(
    (message) => message.direction === "inbound" && !message.language,
  );
  const messageCollection = collection(
    db,
    "users",
    userId,
    "contacts",
    contactId,
    "messages",
  );

  for (let offset = 0; offset < unlabeledMessages.length; offset += 450) {
    const batch = writeBatch(db);
    for (const message of unlabeledMessages.slice(offset, offset + 450)) {
      batch.update(doc(messageCollection, message.id), { language });
    }
    await batch.commit();
  }
}

export async function setMessageSavedToLibrary(
  userId: string,
  contactId: string,
  messageId: string,
  saved: boolean,
  language?: LanguageCode,
) {
  await updateDoc(
    doc(db, "users", userId, "contacts", contactId, "messages", messageId),
    {
      savedToLibrary: saved,
      ...(saved ? { savedAt: serverTimestamp() } : {}),
      ...(saved && language ? { language } : {}),
    },
  );
}

export async function saveOutgoingMessage(
  userId: string,
  contactId: string,
  text: string,
  linqMessageId?: string,
) {
  await addDoc(collection(db, "users", userId, "contacts", contactId, "messages"), {
    text,
    direction: "outbound",
    status: "sent",
    linqMessageId: linqMessageId ?? null,
    createdAt: Date.now(),
    savedAt: serverTimestamp(),
  });
}

function getLinqServerUrl() {
  const configuredUrl = process.env.EXPO_PUBLIC_LINQ_SERVER_URL;
  if (configuredUrl) return configuredUrl.replace(/\/$/, "");

  const transcriptionUrl = process.env.EXPO_PUBLIC_TRANSCRIPTION_URL;
  return transcriptionUrl?.replace(/\/transcribe\/?$/, "") ?? "";
}

export async function sendLinqMessage(input: {
  contactId: string;
  phoneNumber: string;
  text: string;
}) {
  const serverUrl = getLinqServerUrl();
  if (!serverUrl) throw new Error("Set EXPO_PUBLIC_LINQ_SERVER_URL to your server address.");
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in before sending a Linq message.");
  const idToken = await user.getIdToken();

  const response = await fetch(`${serverUrl}/linq/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Linq could not send this message.");
  return body as { chatId?: string; messageId?: string };
}
