import { FirebaseError } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
  type UserCredential,
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { Platform } from "react-native";
import { captureGuestAccount, mergeGuestAccount } from "./accountMigration";
import { auth } from "./firebaseAuth";
import { db } from "./firebaseConfig";

export async function saveUsername(userId: string, username: string) {
  const trimmedUsername = username.trim();
  if (!trimmedUsername) throw new Error("Enter a username.");
  await setDoc(doc(db, "users", userId), { username: trimmedUsername }, { merge: true });
  return trimmedUsername;
}

export async function loadUsername(userId: string) {
  const snapshot = await getDoc(doc(db, "users", userId));
  const username = snapshot.data()?.username;
  return typeof username === "string" ? username : null;
}

export async function signUpWithEmail(email: string, password: string, username: string) {
  const credential = EmailAuthProvider.credential(email.trim(), password);
  const result = auth.currentUser?.isAnonymous
    ? await linkWithCredential(auth.currentUser, credential)
    : await createUserWithEmailAndPassword(auth, email.trim(), password);
  await saveUsername(result.user.uid, username);
  return result.user;
}

export async function logInWithEmail(email: string, password: string) {
  return (await signInWithEmailAndPassword(auth, email.trim(), password)).user;
}

export async function signInWithGoogle(username?: string) {
  if (Platform.OS !== "web") {
    throw new Error("Google sign-in is currently available in the web build. Use email and password on this device.");
  }

  await auth.authStateReady();
  const currentUser = auth.currentUser;
  const shouldLinkGuest = Boolean(currentUser?.isAnonymous && username?.trim());
  const guestSnapshot =
    currentUser?.isAnonymous && !username?.trim()
      ? await captureGuestAccount(currentUser.uid)
      : null;
  const provider = new GoogleAuthProvider();
  let result: UserCredential;
  if (shouldLinkGuest && currentUser) {
    try {
      result = await linkWithPopup(currentUser, provider);
    } catch (error) {
      if (error instanceof FirebaseError && error.code === "auth/credential-already-in-use") {
        throw new Error("This Google account already exists. Switch to Log in and use Log in with Google.");
      }
      throw error;
    }
  } else {
    result = await signInWithPopup(auth, provider);
  }
  if (guestSnapshot) {
    try {
      await mergeGuestAccount(guestSnapshot, result.user.uid);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown migration error.";
      throw new Error(`Google sign-in succeeded, but guest data was not fully merged. Your original guest data remains intact; retry the merge in Settings. ${detail}`);
    }
  }
  if (username?.trim()) await saveUsername(result.user.uid, username);
  return result.user;
}

export async function logOut() {
  await signOut(auth);
}

export type AccountUser = User;
