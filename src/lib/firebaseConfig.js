// Import the functions you need from the SDKs you need
import { getApp, getApps, initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBWP57sJZqcxgBPLIbB8IEMbp97m28uNWg",
  authDomain: "gatherwords-509205.firebaseapp.com",
  projectId: "gatherwords-509205",
  storageBucket: "gatherwords-509205.firebasestorage.app",
  messagingSenderId: "430408208475",
  appId: "1:430408208475:web:d15a081d7a6e582be06f7e",
  measurementId: "G-3SP7WT2GZZ"
};

// Initialize Firebase
export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const storage = getStorage(app);
