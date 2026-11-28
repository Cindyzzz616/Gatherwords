import { ref, uploadBytes } from "firebase/storage";
import { File } from "expo-file-system";
import { Platform } from "react-native";
import { storage } from "./firebaseConfig";
import type { LanguageCode } from "./languages";

const MIME_TYPES = {
  m4a: "audio/m4a",
  "3gp": "audio/3gpp",
  webm: "audio/webm",
} as const;

function recordingFormat(uri: string, mimeType?: string) {
  const uriExtension = uri.match(/\.(m4a|3gp|webm)(?:[?#]|$)/i)?.[1]?.toLowerCase() as keyof typeof MIME_TYPES | undefined;
  const audioType = mimeType?.toLowerCase().split(";")[0];
  const mimeExtension = audioType === "audio/webm"
    ? "webm"
    : audioType === "audio/3gpp"
      ? "3gp"
      : audioType === "audio/mp4" || audioType === "audio/m4a"
        ? "m4a"
        : undefined;
  const extension = uriExtension ?? mimeExtension;
  return {
    extension: extension ?? "m4a",
    contentType: extension ? MIME_TYPES[extension] : MIME_TYPES.m4a,
  };
}

export async function readRecording(uri: string) {
  let audio: Blob;
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    if (!response.ok) throw new Error("Could not read the recording.");
    audio = await response.blob();
  } else {
    audio = new File(uri);
  }
  return { audio, ...recordingFormat(uri, audio.type) };
}

export async function uploadCompressedRecording(userId: string, uri: string, language: LanguageCode) {
  const { audio, extension, contentType } = await readRecording(uri);
  const path = `users/${userId}/recordings/${Date.now()}.${extension}`;

  await uploadBytes(ref(storage, path), audio, {
    contentType,
    customMetadata: { language, recordingQuality: "low" },
  });
  return path;
}
