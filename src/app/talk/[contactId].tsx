import { SymbolView } from "expo-symbols";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  loadContactInboundLanguage,
  saveContactChatId,
  saveContactInboundLanguage,
} from "@/lib/contacts";
import { ensureUser } from "@/lib/ensureUser";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";
import { loadUserLanguages } from "@/lib/userLanguages";
import {
  saveMessageTranslation,
  saveOutgoingMessage,
  sendLinqMessage,
  setMissingInboundMessageLanguages,
  setMessageSavedToLibrary,
  subscribeToContactMessages,
  type ConversationMessage,
} from "@/lib/messages";
import { translateText } from "@/lib/translateText";

type TranslationStatus =
  | { status: "loading" }
  | { status: "translated"; text: string }
  | { status: "error"; message: string };

function getTranslationKey(messageId: string, sourceLanguage: LanguageCode, targetLanguage: LanguageCode) {
  return `${messageId}:${sourceLanguage}:${targetLanguage}`;
}

export default function ConversationPage() {
  const insets = useSafeAreaInsets();
  const { contactId, name, phoneNumber } = useLocalSearchParams<{ contactId: string; name: string; phoneNumber: string }>();
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [translationLanguages, setTranslationLanguages] = useState<{
    source: LanguageCode | null;
    target: LanguageCode | null;
  }>({ source: null, target: null });
  const [targetLanguages, setTargetLanguages] = useState<LanguageCode[]>([]);
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languagesLoaded, setLanguagesLoaded] = useState(false);
  const [translations, setTranslations] = useState<Record<string, TranslationStatus>>({});
  const [savingMessageIds, setSavingMessageIds] = useState<Set<string>>(new Set());
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const chatId = useRef<string | undefined>(undefined);
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  const attemptedTranslations = useRef(new Set<string>());
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    setMessages([]);
    setUserId(null);
    setTranslationLanguages({ source: null, target: null });
    setTargetLanguages([]);
    setLanguageMenuOpen(false);
    setLanguagesLoaded(false);
    setTranslations({});
    attemptedTranslations.current.clear();
    void ensureUser().then((user) => {
      if (!active) return;
      setUserId(user.uid);
      unsubscribe = subscribeToContactMessages(user.uid, contactId, setMessages);
      void Promise.all([
        loadUserLanguages(user.uid),
        loadContactInboundLanguage(user.uid, contactId),
      ]).then(async ([languages, savedInboundLanguage]) => {
        if (!active) return;
        setTargetLanguages(languages.targetLanguage);
        const selectedLanguage = savedInboundLanguage &&
          languages.targetLanguage.includes(savedInboundLanguage)
          ? savedInboundLanguage
          : languages.targetLanguage[0];
        setTranslationLanguages({
          source: selectedLanguage ?? null,
          target: languages.nativeLanguage[0] ?? null,
        });
        if (selectedLanguage && selectedLanguage !== savedInboundLanguage) {
          try {
            await saveContactInboundLanguage(
              user.uid,
              contactId,
              selectedLanguage,
            );
          } catch (error) {
            console.error("Could not save the default incoming language", error);
            Alert.alert(
              "Could not save incoming language",
              error instanceof Error ? error.message : "Try again.",
            );
          }
        }
      }).catch((error) => {
        if (active) console.error("Could not load translation languages", error);
      }).finally(() => {
        if (active) setLanguagesLoaded(true);
      });
    }).catch((error) => {
      if (active) console.error("Could not load messages", error);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [contactId]);

  async function selectInboundLanguage(language: LanguageCode) {
    if (!userId || savingLanguage || language === translationLanguages.source) {
      setLanguageMenuOpen(false);
      return;
    }

    setSavingLanguage(true);
    try {
      if (translationLanguages.source) {
        const previousLanguage = translationLanguages.source;
        await setMissingInboundMessageLanguages(
          userId,
          contactId,
          messages,
          previousLanguage,
        );
        setMessages((current) =>
          current.map((message) =>
            message.direction === "inbound" && !message.language
              ? { ...message, language: previousLanguage }
              : message,
          ),
        );
      }
      await saveContactInboundLanguage(userId, contactId, language);
      setTranslationLanguages((current) => ({ ...current, source: language }));
      setLanguageMenuOpen(false);
    } catch (error) {
      Alert.alert(
        "Could not change incoming language",
        error instanceof Error ? error.message : "Try again.",
      );
    } finally {
      setSavingLanguage(false);
    }
  }

  useEffect(() => {
    const target = translationLanguages.target;
    if (!userId || !target) return;

    for (const message of messages) {
      if (message.direction !== "inbound" || !message.text.trim()) continue;
      const source = message.language ?? translationLanguages.source;
      if (!source || source === target) continue;

      const key = getTranslationKey(message.id, source, target);
      const savedTranslation = message.translation;
      if (savedTranslation?.sourceLanguage === source && savedTranslation.targetLanguage === target) {
        attemptedTranslations.current.add(key);
        setTranslations((current) => ({
          ...current,
          [key]: { status: "translated", text: savedTranslation.text },
        }));
        continue;
      }
      if (attemptedTranslations.current.has(key)) continue;

      attemptedTranslations.current.add(key);
      setTranslations((current) => ({ ...current, [key]: { status: "loading" } }));
      void translateText(message.text, source, target).then(async (translatedText) => {
        if (!mounted.current) return;
        setTranslations((current) => ({
          ...current,
          [key]: { status: "translated", text: translatedText },
        }));
        try {
          await saveMessageTranslation(userId, contactId, message.id, {
            text: translatedText,
            sourceLanguage: source,
            targetLanguage: target,
          });
        } catch (error) {
          console.error("Could not cache message translation", error);
        }
      }).catch((error) => {
        console.error("Could not translate incoming message", error);
        if (mounted.current) {
          setTranslations((current) => ({
            ...current,
            [key]: {
              status: "error",
              message: error instanceof Error ? error.message : "Translation failed.",
            },
          }));
        }
      });
    }
  }, [contactId, messages, translationLanguages, userId]);

  async function toggleLibrarySave(message: ConversationMessage) {
    if (!userId || savingMessageIds.has(message.id)) return;
    setSavingMessageIds((current) => new Set(current).add(message.id));
    try {
      const language =
        message.direction === "inbound"
          ? message.language ?? translationLanguages.source ?? undefined
          : undefined;
      await setMessageSavedToLibrary(
        userId,
        contactId,
        message.id,
        !message.savedToLibrary,
        language,
      );
    } catch (error) {
      Alert.alert(
        message.savedToLibrary ? "Could not remove message" : "Could not save message",
        error instanceof Error ? error.message : "Try again.",
      );
    } finally {
      setSavingMessageIds((current) => {
        const next = new Set(current);
        next.delete(message.id);
        return next;
      });
    }
  }

  async function sendMessage() {
    const message = text.trim();
    if (!message || sending) return;

    setSending(true);
    try {
      const user = await ensureUser();
      const result = await sendLinqMessage({ contactId, phoneNumber, text: message });
      if (result.chatId && result.chatId !== chatId.current) {
        chatId.current = result.chatId;
        await saveContactChatId(user.uid, contactId, result.chatId);
      }
      await saveOutgoingMessage(user.uid, contactId, message, result.messageId);
      setText("");
    } catch (error) {
      Alert.alert("Message not sent", error instanceof Error ? error.message : "Try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.container} keyboardVerticalOffset={insets.top}>
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to contacts" onPress={() => router.back()} style={styles.backButton}>
          <SymbolView name={{ ios: "chevron.left", android: "arrow_back", web: "arrow_back" }} size={22} tintColor="#262626" style={styles.backIcon} />
        </Pressable>
        <View>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.phoneNumber}>{phoneNumber}</Text>
        </View>
      </View>
      {languagesLoaded && targetLanguages.length > 0 ? (
        <View style={styles.languageBar}>
          <Text style={styles.languageBarLabel}>Incoming messages in</Text>
          <View style={styles.languageSelector}>
            {languageMenuOpen ? (
              <ScrollView style={styles.languageMenu} keyboardShouldPersistTaps="handled">
                {targetLanguages.map((code) => {
                  const language = LANGUAGES.find((item) => item.code === code);
                  const selected = code === translationLanguages.source;
                  return (
                    <Pressable
                      key={code}
                      accessibilityRole="radio"
                      accessibilityLabel={language?.label ?? code.toUpperCase()}
                      accessibilityState={{
                        checked: selected,
                        disabled: savingLanguage,
                      }}
                      disabled={savingLanguage}
                      onPress={() => void selectInboundLanguage(code)}
                      style={({ pressed }) => [
                        styles.languageOption,
                        selected && styles.selectedLanguageOption,
                        pressed && styles.languageOptionPressed,
                      ]}
                    >
                      <Text style={styles.languageOptionName}>
                        {language?.label ?? code}
                      </Text>
                      <Text style={styles.languageOptionCode}>
                        {code.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Incoming messages in ${LANGUAGES.find((language) => language.code === translationLanguages.source)?.label ?? "selected target language"}`}
              accessibilityState={{
                expanded: languageMenuOpen,
                disabled: savingLanguage || targetLanguages.length < 2,
              }}
              disabled={savingLanguage || targetLanguages.length < 2}
              onPress={() => setLanguageMenuOpen((open) => !open)}
              style={({ pressed }) => [
                styles.languageButton,
                pressed && styles.languageButtonPressed,
              ]}
            >
              <Text style={styles.languageButtonText}>
                {LANGUAGES.find((language) => language.code === translationLanguages.source)?.label ??
                  "Choose language"}
              </Text>
              {targetLanguages.length > 1 ? (
                <SymbolView
                  name={{ ios: "chevron.down", android: "arrow_drop_down", web: "arrow_drop_down" }}
                  size={16}
                  tintColor="#525252"
                  style={styles.languageChevron}
                />
              ) : null}
            </Pressable>
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={scrollView}
        scrollEnabled={Platform.OS !== "web"}
        contentContainerStyle={styles.messages}
        onContentSizeChange={() => scrollView.current?.scrollToEnd({ animated: true })}
      >
        {messages.length === 0 ? <Text style={styles.empty}>Start a conversation with {name}.</Text> : null}
        {messages.map((message) => {
          const source = message.language ?? translationLanguages.source;
          const target = translationLanguages.target;
          const translationKey = source && target ? getTranslationKey(message.id, source, target) : null;
          const translationStatus = translationKey ? translations[translationKey] : undefined;
          const savedTranslation =
            source && target &&
            message.translation?.sourceLanguage === source &&
            message.translation.targetLanguage === target
              ? message.translation.text
              : null;

          return (
            <View
              key={message.id}
              style={[styles.messageRow, message.direction === "outbound" && styles.outboundMessageRow]}
            >
              <View style={[styles.bubble, message.direction === "outbound" ? styles.outbound : styles.inbound]}>
                <Text style={[styles.messageText, message.direction === "outbound" && styles.outboundText]}>{message.text}</Text>
                {message.direction === "inbound" && source && target && source !== target ? (
                  <View style={styles.translation}>
                    <Text style={styles.translationLabel}>
                      {LANGUAGES.find((language) => language.code === source)?.label} to{" "}
                      {LANGUAGES.find((language) => language.code === target)?.label}
                    </Text>
                    <Text style={styles.translationText}>
                      {translationStatus?.status === "translated"
                        ? translationStatus.text
                        : savedTranslation ?? (translationStatus?.status === "error"
                          ? `Translation failed: ${translationStatus.message}`
                          : "Translating...")}
                    </Text>
                  </View>
                ) : null}
                {message.direction === "inbound" && languagesLoaded && (!source || !target) ? (
                  <Text style={styles.translationHint}>Choose native and target languages in Settings to see translations.</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={message.savedToLibrary ? "Remove message from Library" : "Save message to Library"}
                accessibilityState={{ disabled: savingMessageIds.has(message.id), selected: message.savedToLibrary }}
                disabled={savingMessageIds.has(message.id)}
                onPress={() => void toggleLibrarySave(message)}
                style={({ pressed }) => [
                  styles.saveButton,
                  message.savedToLibrary && styles.savedButton,
                  pressed && styles.saveButtonPressed,
                  savingMessageIds.has(message.id) && styles.saveButtonDisabled,
                ]}
              >
                <SymbolView
                  name={{
                    ios: message.savedToLibrary ? "bookmark.fill" : "bookmark",
                    android: message.savedToLibrary ? "bookmark" : "bookmark_border",
                    web: message.savedToLibrary ? "bookmark" : "bookmark_border",
                  }}
                  size={18}
                  tintColor={message.savedToLibrary ? "#262626" : "#737373"}
                  style={styles.saveIcon}
                />
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Message"
          placeholderTextColor="#737373"
          multiline
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: !text.trim() || sending }}
          disabled={!text.trim() || sending}
          onPress={() => void sendMessage()}
          style={({ pressed }) => [styles.sendButton, (!text.trim() || sending) && styles.sendButtonDisabled, pressed && styles.sendButtonPressed]}
        >
          <SymbolView name={{ ios: "arrow.up", android: "send", web: "send" }} size={20} tintColor="#FFFFFF" style={styles.sendIcon} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#FFFFFF" },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: "#E5E5E5" },
  backButton: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  backIcon: { width: 22, height: 22 },
  name: { color: "#262626", fontSize: 18, fontWeight: "700" },
  phoneNumber: { marginTop: 2, color: "#737373", fontSize: 13 },
  languageBar: { zIndex: 2, elevation: 2, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#E5E5E5", backgroundColor: "#FFFFFF" },
  languageBarLabel: { color: "#737373", fontSize: 13 },
  languageSelector: { position: "relative", zIndex: 3 },
  languageButton: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, borderRadius: 18, backgroundColor: "#F0F0F0" },
  languageButtonText: { color: "#262626", fontSize: 14, fontWeight: "600" },
  languageChevron: { width: 16, height: 16 },
  languageButtonPressed: { opacity: 0.7 },
  languageMenu: { position: "absolute", top: 42, right: 0, zIndex: 5, minWidth: 170, maxHeight: 300, padding: 6, borderWidth: 1, borderColor: "#E5E5E5", borderRadius: 12, backgroundColor: "#FFFFFF", shadowColor: "#000000", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  languageOption: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, paddingHorizontal: 10, borderRadius: 8 },
  selectedLanguageOption: { backgroundColor: "#F0F0F0" },
  languageOptionPressed: { opacity: 0.65 },
  languageOptionName: { color: "#262626", fontSize: 14 },
  languageOptionCode: { color: "#737373", fontSize: 12 },
  messages: { flexGrow: 1, padding: 16, gap: 8, justifyContent: "flex-end" },
  empty: { alignSelf: "center", marginBottom: 24, color: "#737373", fontSize: 14 },
  messageRow: { width: "100%", flexDirection: "row", alignItems: "flex-end", gap: 6 },
  outboundMessageRow: { flexDirection: "row-reverse" },
  bubble: { maxWidth: "80%", flexShrink: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  inbound: { backgroundColor: "#F0F0F0" },
  outbound: { backgroundColor: "#262626" },
  saveButton: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#F5F5F5" },
  savedButton: { backgroundColor: "#E5E5E5" },
  saveIcon: { width: 18, height: 18 },
  saveButtonPressed: { opacity: 0.7 },
  saveButtonDisabled: { opacity: 0.5 },
  messageText: { color: "#262626", fontSize: 16, lineHeight: 21 },
  outboundText: { color: "#FFFFFF" },
  translation: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: "#D4D4D4" },
  translationLabel: { marginBottom: 3, color: "#737373", fontSize: 11 },
  translationText: { color: "#404040", fontSize: 14, lineHeight: 19 },
  translationHint: { marginTop: 6, color: "#737373", fontSize: 12, lineHeight: 16 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#E5E5E5" },
  input: { flex: 1, maxHeight: 112, minHeight: 46, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 23, backgroundColor: "#F0F0F0", color: "#262626", fontSize: 16 },
  sendButton: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: "#262626" },
  sendButtonDisabled: { backgroundColor: "#A3A3A3" },
  sendButtonPressed: { transform: [{ scale: 0.95 }] },
  sendIcon: { width: 20, height: 20 },
});
