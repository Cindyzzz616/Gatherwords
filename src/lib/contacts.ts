import { addDoc, collection, deleteDoc, doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";

import { db } from "./firebaseConfig";
import { parseLanguageCode, type LanguageCode } from "./languages";

export type UserContact = {
  id: string;
  name: string;
  phoneNumber: string;
};

export async function addUserContact(userId: string, name: string, phoneNumber: string) {
  const trimmedName = name.trim();
  const trimmedPhoneNumber = phoneNumber.trim();
  if (!trimmedName || !trimmedPhoneNumber) {
    throw new Error("Enter both a name and phone number.");
  }

  await addDoc(collection(db, "users", userId, "contacts"), {
    name: trimmedName,
    phoneNumber: trimmedPhoneNumber,
  });
}

export async function deleteUserContact(userId: string, contactId: string) {
  await deleteDoc(doc(db, "users", userId, "contacts", contactId));
}

export function subscribeToUserContacts(
  userId: string,
  onChange: (contacts: UserContact[]) => void,
) {
  return onSnapshot(collection(db, "users", userId, "contacts"), (snapshot) => {
    onChange(snapshot.docs.map((contact) => {
      const data = contact.data();
      return {
        id: contact.id,
        name: typeof data.name === "string" ? data.name : "",
        phoneNumber: typeof data.phoneNumber === "string" ? data.phoneNumber : "",
      };
    }));
  });
}

export async function saveContactChatId(userId: string, contactId: string, chatId: string) {
  await setDoc(doc(db, "users", userId, "contacts", contactId), { linqChatId: chatId }, { merge: true });
}

export async function loadContactInboundLanguage(userId: string, contactId: string) {
  const snapshot = await getDoc(doc(db, "users", userId, "contacts", contactId));
  return parseLanguageCode(snapshot.data()?.inboundLanguage);
}

export async function saveContactInboundLanguage(
  userId: string,
  contactId: string,
  language: LanguageCode,
) {
  await setDoc(
    doc(db, "users", userId, "contacts", contactId),
    { inboundLanguage: language },
    { merge: true },
  );
}
