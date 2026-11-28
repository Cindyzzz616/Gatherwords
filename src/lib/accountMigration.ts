import { FirebaseError } from "firebase/app";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import {
  getDownloadURL,
  getMetadata,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";

import { db, storage } from "./firebaseConfig";

type StoredDocument = { id: string; data: DocumentData };
type GuestContact = StoredDocument & { messages: StoredDocument[] };
type GuestRecording = {
  sourcePath: string;
  downloadUrl: string;
  contentType?: string;
  customMetadata?: Record<string, string>;
};

export type GuestAccountSnapshot = {
  sourceUserId: string;
  profile: DocumentData | null;
  encounters: StoredDocument[];
  contacts: GuestContact[];
  recordings: GuestRecording[];
};

let pendingGuestMerge: { targetUserId: string; snapshot: GuestAccountSnapshot } | null = null;

export async function captureGuestAccount(sourceUserId: string): Promise<GuestAccountSnapshot> {
  const [profileSnapshot, encountersSnapshot, contactsSnapshot] = await Promise.all([
    getDoc(doc(db, "users", sourceUserId)),
    getDocs(collection(db, "users", sourceUserId, "encounters")),
    getDocs(collection(db, "users", sourceUserId, "contacts")),
  ]);
  const encounters = encountersSnapshot.docs.map((snapshot) => ({
    id: snapshot.id,
    data: snapshot.data(),
  }));
  const contacts = await Promise.all(contactsSnapshot.docs.map(async (contact) => {
    const messages = await getDocs(collection(db, "users", sourceUserId, "contacts", contact.id, "messages"));
    return {
      id: contact.id,
      data: contact.data(),
      messages: messages.docs.map((message) => ({ id: message.id, data: message.data() })),
    };
  }));

  const recordingPaths = new Set(
    encounters.flatMap(({ data }) =>
      typeof data.storagePath === "string" && data.storagePath ? [data.storagePath] : [],
    ),
  );
  const recordings: GuestRecording[] = [];
  for (const sourcePath of recordingPaths) {
    if (!sourcePath.startsWith(`users/${sourceUserId}/recordings/`)) {
      throw new Error("Guest data contains an invalid recording path.");
    }
    const fileRef = storageRef(storage, sourcePath);
    const [downloadUrl, metadata] = await Promise.all([
      getDownloadURL(fileRef),
      getMetadata(fileRef),
    ]);
    recordings.push({
      sourcePath,
      downloadUrl,
      contentType: metadata.contentType,
      customMetadata: metadata.customMetadata,
    });
  }

  return {
    sourceUserId,
    profile: profileSnapshot.exists() ? profileSnapshot.data() : null,
    encounters,
    contacts,
    recordings,
  };
}

function isMissingStorageObject(error: unknown) {
  return error instanceof FirebaseError && error.code === "storage/object-not-found";
}

async function mergeDocument(reference: ReturnType<typeof doc>, sourceData: DocumentData) {
  const targetSnapshot = await getDoc(reference);
  await setDoc(reference, { ...sourceData, ...(targetSnapshot.data() ?? {}) }, { merge: true });
}

async function copyGuestRecordings(
  snapshot: GuestAccountSnapshot,
  targetUserId: string,
) {
  const paths = new Map<string, string>();
  for (const recording of snapshot.recordings) {
    const fileName = recording.sourcePath.slice(recording.sourcePath.lastIndexOf("/") + 1);
    const targetPath = `users/${targetUserId}/recordings/guest-${snapshot.sourceUserId}-${fileName}`;
    const targetRef = storageRef(storage, targetPath);
    try {
      await getMetadata(targetRef);
    } catch (error) {
      if (!isMissingStorageObject(error)) throw error;
      const response = await fetch(recording.downloadUrl);
      if (!response.ok) throw new Error("Could not download a guest recording for migration.");
      const blob = await response.blob();
      await uploadBytes(targetRef, blob, {
        ...(recording.contentType ? { contentType: recording.contentType } : {}),
        ...(recording.customMetadata ? { customMetadata: recording.customMetadata } : {}),
      });
    }
    paths.set(recording.sourcePath, targetPath);
  }
  return paths;
}

export async function mergeGuestAccount(
  snapshot: GuestAccountSnapshot,
  targetUserId: string,
) {
  if (snapshot.sourceUserId === targetUserId) return;
  pendingGuestMerge = { targetUserId, snapshot };
  await applyGuestAccountMerge(snapshot, targetUserId);
  pendingGuestMerge = null;
}

async function applyGuestAccountMerge(
  snapshot: GuestAccountSnapshot,
  targetUserId: string,
) {
  const profileRef = doc(db, "users", targetUserId);
  if (snapshot.profile) await mergeDocument(profileRef, snapshot.profile);

  const recordingPaths = await copyGuestRecordings(snapshot, targetUserId);
  for (const encounter of snapshot.encounters) {
    const encounterId = `guest-${snapshot.sourceUserId}-${encounter.id}`;
    const data = { ...encounter.data };
    if (typeof data.storagePath === "string") {
      data.storagePath = recordingPaths.get(data.storagePath) ?? data.storagePath;
    }
    await mergeDocument(doc(db, "users", targetUserId, "encounters", encounterId), data);
  }

  const targetContacts = await getDocs(collection(db, "users", targetUserId, "contacts"));
  const contactIdsByPhone = new Map<string, string>();
  for (const contact of targetContacts.docs) {
    const phoneNumber = contact.data().phoneNumber;
    if (typeof phoneNumber === "string" && phoneNumber.trim()) {
      const normalizedPhone = phoneNumber.trim().replace(/[^\d+]/g, "");
      if (!contactIdsByPhone.has(normalizedPhone)) contactIdsByPhone.set(normalizedPhone, contact.id);
    }
  }

  for (const contact of snapshot.contacts) {
    const phoneNumber = contact.data.phoneNumber;
    const normalizedPhone = typeof phoneNumber === "string"
      ? phoneNumber.trim().replace(/[^\d+]/g, "")
      : "";
    const contactId = contactIdsByPhone.get(normalizedPhone)
      ?? `guest-${snapshot.sourceUserId}-${contact.id}`;
    await mergeDocument(
      doc(db, "users", targetUserId, "contacts", contactId),
      contact.data,
    );

    for (const message of contact.messages) {
      const messageId = `guest-${snapshot.sourceUserId}-${message.id}`;
      await mergeDocument(
        doc(db, "users", targetUserId, "contacts", contactId, "messages", messageId),
        message.data,
      );
    }
  }
}

export function hasPendingGuestMerge(targetUserId: string) {
  return pendingGuestMerge?.targetUserId === targetUserId;
}

export async function retryPendingGuestMerge(targetUserId: string) {
  if (!pendingGuestMerge || pendingGuestMerge.targetUserId !== targetUserId) {
    throw new Error("There is no pending guest-data merge for this account.");
  }
  await applyGuestAccountMerge(pendingGuestMerge.snapshot, targetUserId);
  pendingGuestMerge = null;
}
