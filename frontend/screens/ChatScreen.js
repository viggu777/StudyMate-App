import React, { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
  Platform,
  Alert,
  Modal,
  ScrollView,
  Pressable,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { auth } from "../firebase";
import { getApiUrl } from "../config/networkConfig";
import AsyncStorage from "@react-native-async-storage/async-storage";
import MathText from "../components/MathText";
import TypingDots from "../components/TypingDots";

const CHAT_API_URL = getApiUrl("chat");
const PDFS_API_URL = getApiUrl("pdfs");
const STORAGE_KEY = "@StudyMate:pomodoro_sessions";

// --- Theme Colors ---
const theme = {
  primary: "#2563eb",
  primaryLight: "#3b82f6",
  secondary: "#059669",
  lightGray: "#f3f4f6",
  mediumGray: "#6b7280",
  darkGray: "#1f2937",
  white: "#ffffff",
  danger: "#ef4444",
  backgroundGradientEnd: "#f0f5ff",
};

export default function ChatScreen() {
  const [messages, setMessages] = useState([
    {
      id: "1",
      text: "Hey! 👋 I'm your study assistant. Ask me about your schedule, productivity, study plan — or try a math question like “Solve $x^2 - 5x + 6 = 0$”!",
      sender: "bot",
      timestamp: new Date(),
    },
  ]);
  const [inputText, setInputText] = useState("");
  const [loading, setLoading] = useState(false);
  const flatListRef = useRef(null);

  // RAG states
  const [useRAG, setUseRAG] = useState(false);
  const [pdfs, setPdfs] = useState([]);
  const [pdfsLoading, setPdfsLoading] = useState(false);
  const [selectedSubject, setSelectedSubject] = useState(null);
  const [selectedUnit, setSelectedUnit] = useState(null);
  const [selectedPdfId, setSelectedPdfId] = useState(null);
  const [filterModalVisible, setFilterModalVisible] = useState(false);

  // Load study sessions from AsyncStorage
  const loadStudySessions = async () => {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEY);
      return data ? JSON.parse(data) : [];
    } catch (error) {
      console.error("Error loading sessions:", error);
      return [];
    }
  };

  const loadPdfs = async () => {
    if (!auth.currentUser) return;
    setPdfsLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(PDFS_API_URL, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to fetch PDFs");
      const data = await res.json();
      // Only ready PDFs are usable for RAG; keep backward compat for old docs without status
      const ready = Array.isArray(data)
        ? data.filter((p) => !p.status || p.status === "ready")
        : [];
      // Prefer ready, but if none have status field, show all (backward compat)
      const hasStatusField = Array.isArray(data) && data.some((p) => p.status);
      setPdfs(hasStatusField ? data.filter((p) => p.status === "ready") : ready);
    } catch (e) {
      console.error("Error loading PDFs for RAG:", e);
    } finally {
      setPdfsLoading(false);
    }
  };

  useEffect(() => {
    if (useRAG) {
      loadPdfs();
    } else {
      setSelectedSubject(null);
      setSelectedUnit(null);
      setSelectedPdfId(null);
    }
  }, [useRAG]);

  // Keep the latest message / typing indicator in view
  useEffect(() => {
    if (loading) {
      const t = setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
      return () => clearTimeout(t);
    }
  }, [loading]);

  const handleToggleRAG = () => {
    setUseRAG((prev) => !prev);
  };

  const handleSelectSubject = (subject) => {
    if (selectedSubject === subject) {
      setSelectedSubject(null);
      setSelectedUnit(null);
      setSelectedPdfId(null);
    } else {
      setSelectedSubject(subject);
      setSelectedUnit(null);
      setSelectedPdfId(null);
    }
  };

  const handleSelectUnit = (unit) => {
    if (selectedUnit === unit) {
      setSelectedUnit(null);
      setSelectedPdfId(null);
    } else {
      setSelectedUnit(unit);
      setSelectedPdfId(null);
    }
  };

  const handleSelectPdf = (pdfId) => {
    const pdf = pdfs.find((p) => p._id === pdfId);
    if (pdf) {
      setSelectedSubject(pdf.subject || "General");
      setSelectedUnit(pdf.unit || "Uncategorized");
      setSelectedPdfId(pdfId);
    } else {
      setSelectedPdfId(pdfId);
    }
    setFilterModalVisible(false);
  };

  const handleClearFilters = () => {
    setSelectedSubject(null);
    setSelectedUnit(null);
    setSelectedPdfId(null);
  };

  const getFilterLabel = () => {
    if (selectedPdfId) {
      const pdf = pdfs.find((p) => p._id === selectedPdfId);
      return pdf ? pdf.originalname : "Selected PDF";
    }
    if (selectedUnit && selectedSubject) return `${selectedSubject} / ${selectedUnit}`;
    if (selectedSubject) return selectedSubject;
    return "All PDFs";
  };

  const sendMessage = async (text) => {
    if (!text.trim()) return;

    // Add user message to chat
    const userMessage = {
      id: Date.now().toString(),
      text: text.trim(),
      sender: "user",
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setInputText("");

    // Scroll to bottom
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);

    setLoading(true);

    try {
      // Load study sessions
      const studySessions = await loadStudySessions();

      // Call chat API
      if (!auth.currentUser) {
        throw new Error("Not signed in. Please log in again.");
      }
      const token = await auth.currentUser.getIdToken();
      const body = {
        message: text.trim(),
        studySessions,
        useRAG: useRAG === true,
      };
      if (useRAG) {
        const filters = {};
        if (selectedSubject) filters.subject = selectedSubject;
        if (selectedUnit) filters.unit = selectedUnit;
        if (selectedPdfId) filters.pdfId = selectedPdfId;
        if (Object.keys(filters).length > 0) body.filters = filters;
      }

      const response = await fetch(CHAT_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        let serverMsg = `Server error (${response.status})`;
        try {
          const errText = await response.text();
          try {
            const parsed = JSON.parse(errText);
            if (parsed.message) serverMsg = parsed.message;
          } catch (_) {
            if (errText) serverMsg = errText.slice(0, 300);
          }
        } catch (_) {}
        throw new Error(serverMsg);
      }

      const data = await response.json();
      const botMessage = {
        id: (Date.now() + 1).toString(),
        text: data.message || data.reply || "I couldn't generate a response.",
        sender: "bot",
        timestamp: data.timestamp ? new Date(data.timestamp) : new Date(),
        sources: Array.isArray(data.sources) ? data.sources : [],
        contextUsed: data.contextUsed === true,
      };

      setMessages((prev) => [...prev, botMessage]);

      // Scroll to bottom
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    } catch (error) {
      console.error("Error sending message:", error);
      const isNetwork = String(error?.message || error).includes("Network request failed");
      const errorMessage = {
        id: (Date.now() + 1).toString(),
        text: isNetwork
          ? `⚠️ Can't reach backend at ${CHAT_API_URL}. Make sure backend is running (node index.js) and your phone + laptop are on the same WiFi. Current IP in config/networkConfig.js may be stale — run 'hostname -I' and update LAPTOP_IP.`
          : `Sorry, I couldn't process that (${error.message}). Please try again.`,
        sender: "bot",
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickAction = (prompt) => {
    sendMessage(prompt);
  };

  const renderMessage = ({ item }) => {
    const isUser = item.sender === "user";

    return (
      <View style={[styles.messageRow, isUser && styles.userMessageRow]}>
        <View
          style={[
            styles.messageBubble,
            isUser ? styles.userBubble : styles.botBubble,
          ]}
        >
          <MathText
            text={item.text}
            color={isUser ? theme.white : theme.darkGray}
            fontSize={14}
            textStyle={[styles.messageText, isUser && styles.userMessageText]}
          />
          {!isUser && item.sources && item.sources.length > 0 && (
            <View style={styles.sourcesContainer}>
              <Text style={styles.sourcesTitle}>
                Sources {item.contextUsed ? "• Based on your study materials" : ""}
              </Text>
              {item.sources.map((s) => (
                <View key={s.id || s.pdfId} style={styles.sourceRow}>
                  <Ionicons name="document-text-outline" size={12} color={theme.primary} />
                  <Text style={styles.sourceText} numberOfLines={2}>
                    {s.originalname} — {s.subject} — {s.unit}
                    {s.page != null ? ` (p. ${s.page})` : ""}
                  </Text>
                </View>
              ))}
            </View>
          )}
          <Text style={[styles.timestamp, isUser && styles.userTimestamp]}>
            {item.timestamp.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </Text>
        </View>
      </View>
    );
  };

  const subjects = [...new Set(pdfs.map((p) => p.subject || "General"))].sort();
  const unitsForSelectedSubject = selectedSubject
    ? [...new Set(pdfs.filter((p) => (p.subject || "General") === selectedSubject).map((p) => p.unit || "Uncategorized"))].sort()
    : [];
  const pdfsForSelected = pdfs.filter((p) => {
    if (selectedSubject && (p.subject || "General") !== selectedSubject) return false;
    if (selectedUnit && (p.unit || "Uncategorized") !== selectedUnit) return false;
    return true;
  });

  return (
    <LinearGradient
      colors={[theme.primary, theme.backgroundGradientEnd]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <StatusBar
          barStyle="light-content"
          backgroundColor="transparent"
          translucent={true}
        />

        {/* Header */}
        <View style={styles.header}>
          <Ionicons name="chatbubble" size={28} color={theme.white} />
          <Text style={styles.headerText}>Study Assistant</Text>
        </View>

        {/* RAG Toggle */}
        <View style={styles.ragContainer}>
          <View style={styles.ragRow}>
            <View style={styles.ragLabelRow}>
              <Ionicons name="document-text" size={18} color={theme.white} />
              <Text style={styles.ragLabel}>Ask my PDFs</Text>
            </View>
            <TouchableOpacity
              onPress={handleToggleRAG}
              style={[styles.toggle, useRAG && styles.toggleActive]}
              activeOpacity={0.8}
            >
              <Text style={[styles.toggleText, useRAG && styles.toggleTextActive]}>
                {useRAG ? "ON" : "OFF"}
              </Text>
            </TouchableOpacity>
          </View>
          {useRAG && (
            <View style={styles.filterRow}>
              {pdfsLoading ? (
                <ActivityIndicator size="small" color={theme.white} />
              ) : pdfs.length === 0 ? (
                <Text style={styles.emptyPdfText}>No study PDFs available yet.</Text>
              ) : (
                <TouchableOpacity
                  style={styles.filterButton}
                  onPress={() => setFilterModalVisible(true)}
                >
                  <Ionicons name="filter" size={14} color={theme.primary} />
                  <Text style={styles.filterButtonText} numberOfLines={1}>
                    {getFilterLabel()}
                  </Text>
                  <Ionicons name="chevron-down" size={14} color={theme.primary} />
                </TouchableOpacity>
              )}
              {(selectedSubject || selectedUnit || selectedPdfId) && pdfs.length > 0 && (
                <TouchableOpacity onPress={handleClearFilters} style={styles.clearButton}>
                  <Text style={styles.clearText}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {/* Messages List */}
        <FlatList
          ref={flatListRef}
          data={messages}
          renderItem={renderMessage}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.messagesList}
          onContentSizeChange={() =>
            flatListRef.current?.scrollToEnd({ animated: true })
          }
        />

        {/* Typing indicator while the bot is generating */}
        {loading && (
          <View style={styles.messageRow}>
            <View style={[styles.messageBubble, styles.botBubble, styles.typingBubble]}>
              <TypingDots color={theme.primary} />
              <Text style={styles.typingText}>StudyMate is thinking…</Text>
            </View>
          </View>
        )}

        {/* Quick Actions */}
        <View style={styles.quickActionsContainer}>
          <TouchableOpacity
            style={styles.quickActionBtn}
            onPress={() =>
              handleQuickAction(
                "What should I study today based on my timetable?",
              )
            }
          >
            <Ionicons name="calendar" size={20} color={theme.primary} />
            <Text style={styles.quickActionText}>What to study</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.quickActionBtn}
            onPress={() =>
              handleQuickAction(
                "How productive have I been? Analyze my study sessions.",
              )
            }
          >
            <Ionicons name="stats-chart" size={20} color={theme.primary} />
            <Text style={styles.quickActionText}>Productivity</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.quickActionBtn}
            onPress={() =>
              handleQuickAction(
                "How can I improve my study plan and consistency?",
              )
            }
          >
            <Ionicons name="bulb" size={20} color={theme.primary} />
            <Text style={styles.quickActionText}>Study tips</Text>
          </TouchableOpacity>
        </View>

        {/* Input Box */}
        <View style={styles.inputContainer}>
          <TextInput
            style={styles.input}
            placeholder="Ask me anything..."
            placeholderTextColor={theme.mediumGray}
            value={inputText}
            onChangeText={setInputText}
            multiline
            maxHeight={80}
            editable={!loading}
          />
          <TouchableOpacity
            style={[
              styles.sendButton,
              (loading || !inputText.trim()) && styles.sendButtonDisabled,
            ]}
            onPress={() => sendMessage(inputText)}
            disabled={loading || !inputText.trim()}
          >
            {loading ? (
              <ActivityIndicator color={theme.white} size={20} />
            ) : (
              <Ionicons name="send" size={20} color={theme.white} />
            )}
          </TouchableOpacity>
        </View>

        {/* Filter Modal */}
        <Modal
          animationType="slide"
          transparent={true}
          visible={filterModalVisible}
          onRequestClose={() => setFilterModalVisible(false)}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setFilterModalVisible(false)}>
            <Pressable style={styles.modalContent} onPress={() => {}}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Filter PDFs</Text>
                <TouchableOpacity onPress={() => setFilterModalVisible(false)}>
                  <Ionicons name="close" size={24} color={theme.darkGray} />
                </TouchableOpacity>
              </View>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
                {/* Subject */}
                <Text style={styles.modalLabel}>Subject</Text>
                <View style={styles.chipContainer}>
                  <TouchableOpacity
                    style={[styles.chip, !selectedSubject && styles.chipActive]}
                    onPress={handleClearFilters}
                  >
                    <Text style={[styles.chipText, !selectedSubject && styles.chipTextActive]}>All subjects</Text>
                  </TouchableOpacity>
                  {subjects.map((subj) => (
                    <TouchableOpacity
                      key={subj}
                      style={[styles.chip, selectedSubject === subj && styles.chipActive]}
                      onPress={() => handleSelectSubject(subj)}
                    >
                      <Text style={[styles.chipText, selectedSubject === subj && styles.chipTextActive]}>{subj}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Unit */}
                {selectedSubject && unitsForSelectedSubject.length > 0 && (
                  <>
                    <Text style={styles.modalLabel}>Unit</Text>
                    <View style={styles.chipContainer}>
                      <TouchableOpacity
                        style={[styles.chip, !selectedUnit && styles.chipActive]}
                        onPress={() => handleSelectUnit(null)}
                      >
                        <Text style={[styles.chipText, !selectedUnit && styles.chipTextActive]}>All units</Text>
                      </TouchableOpacity>
                      {unitsForSelectedSubject.map((unit) => (
                        <TouchableOpacity
                          key={unit}
                          style={[styles.chip, selectedUnit === unit && styles.chipActive]}
                          onPress={() => handleSelectUnit(unit)}
                        >
                          <Text style={[styles.chipText, selectedUnit === unit && styles.chipTextActive]}>{unit}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}

                {/* PDF */}
                <Text style={styles.modalLabel}>PDF {pdfsForSelected.length > 0 ? `(${pdfsForSelected.length})` : ""}</Text>
                <View style={styles.pdfList}>
                  <TouchableOpacity
                    style={[styles.pdfOption, !selectedPdfId && styles.pdfOptionActive]}
                    onPress={() => { setSelectedPdfId(null); setFilterModalVisible(false); }}
                  >
                    <Ionicons name="documents-outline" size={18} color={!selectedPdfId ? theme.white : theme.primary} />
                    <Text style={[styles.pdfOptionText, !selectedPdfId && styles.pdfOptionTextActive]}>All PDFs {selectedSubject || selectedUnit ? "in selection" : ""}</Text>
                  </TouchableOpacity>
                  {pdfsForSelected.map((pdf) => (
                    <TouchableOpacity
                      key={pdf._id}
                      style={[styles.pdfOption, selectedPdfId === pdf._id && styles.pdfOptionActive]}
                      onPress={() => handleSelectPdf(pdf._id)}
                    >
                      <Ionicons name="document-text-outline" size={18} color={selectedPdfId === pdf._id ? theme.white : theme.primary} />
                      <View style={{ flex: 1, marginLeft: 8 }}>
                        <Text style={[styles.pdfOptionText, selectedPdfId === pdf._id && styles.pdfOptionTextActive]} numberOfLines={1}>
                          {pdf.originalname}
                        </Text>
                        <Text style={styles.pdfOptionSubtext} numberOfLines={1}>
                          {pdf.subject} — {pdf.unit}
                        </Text>
                      </View>
                      {selectedPdfId === pdf._id && <Ionicons name="checkmark" size={18} color={theme.white} />}
                    </TouchableOpacity>
                  ))}
                  {pdfsForSelected.length === 0 && (
                    <Text style={styles.emptyModalText}>No PDFs match this filter.</Text>
                  )}
                </View>
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: {
    flex: 1,
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight : 0,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 15,
    gap: 10,
  },
  headerText: {
    fontSize: 22,
    fontWeight: "bold",
    color: theme.white,
  },
  ragContainer: {
    backgroundColor: "rgba(255,255,255,0.15)",
    marginHorizontal: 12,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  ragRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  ragLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  ragLabel: {
    color: theme.white,
    fontWeight: "700",
    fontSize: 14,
  },
  toggle: {
    backgroundColor: "rgba(255,255,255,0.9)",
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 20,
    minWidth: 56,
    alignItems: "center",
  },
  toggleActive: {
    backgroundColor: theme.secondary,
  },
  toggleText: {
    color: theme.darkGray,
    fontWeight: "700",
    fontSize: 12,
  },
  toggleTextActive: {
    color: theme.white,
  },
  filterRow: {
    flexDirection: "row",
    marginTop: 10,
    alignItems: "center",
    gap: 8,
  },
  filterButton: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.95)",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
    gap: 6,
  },
  filterButtonText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    color: theme.darkGray,
  },
  emptyPdfText: {
    color: "rgba(255,255,255,0.9)",
    fontSize: 12,
    fontStyle: "italic",
  },
  clearButton: {
    backgroundColor: "rgba(255,255,255,0.25)",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  clearText: {
    color: theme.white,
    fontWeight: "700",
    fontSize: 12,
  },
  messagesList: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexGrow: 1,
  },
  messageRow: {
    flexDirection: "row",
    marginBottom: 12,
    justifyContent: "flex-start",
  },
  userMessageRow: {
    justifyContent: "flex-end",
  },
  messageBubble: {
    maxWidth: "80%",
    padding: 12,
    borderRadius: 12,
  },
  botBubble: {
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    // Bot bubbles must claim the available row width (capped by maxWidth:
    // 80% on messageBubble). Without flex, the MathText WebView sizes the
    // bubble to its own narrow intrinsic width and text gets clipped.
    flex: 1,
  },
  userBubble: {
    backgroundColor: theme.primary,
  },
  messageText: {
    fontSize: 14,
    color: theme.darkGray,
    lineHeight: 20,
  },
  userMessageText: {
    color: theme.white,
  },
  typingBubble: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginLeft: 16,
    marginBottom: 12,
    paddingVertical: 6,
  },
  typingText: {
    fontSize: 12,
    fontStyle: "italic",
    color: theme.mediumGray,
  },
  sourcesContainer: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "rgba(37,99,235,0.15)",
    gap: 4,
  },
  sourcesTitle: {
    fontSize: 11,
    fontWeight: "700",
    color: theme.primary,
    marginBottom: 2,
  },
  sourceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sourceText: {
    flex: 1,
    fontSize: 11,
    color: theme.mediumGray,
    lineHeight: 14,
  },
  timestamp: {
    fontSize: 11,
    color: theme.mediumGray,
    marginTop: 4,
  },
  userTimestamp: {
    color: "rgba(255, 255, 255, 0.7)",
  },
  quickActionsContainer: {
    flexDirection: "row",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    justifyContent: "space-around",
  },
  quickActionBtn: {
    flex: 1,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    gap: 4,
  },
  quickActionText: {
    fontSize: 11,
    fontWeight: "600",
    color: theme.primary,
    textAlign: "center",
  },
  inputContainer: {
    flexDirection: "row",
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
    alignItems: "flex-end",
  },
  input: {
    flex: 1,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    color: theme.darkGray,
    fontSize: 14,
    maxHeight: 80,
  },
  sendButton: {
    backgroundColor: theme.secondary,
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: theme.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: "85%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: theme.darkGray,
  },
  modalLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: theme.darkGray,
    marginTop: 12,
    marginBottom: 8,
  },
  chipContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    backgroundColor: theme.lightGray,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "transparent",
  },
  chipActive: {
    backgroundColor: theme.primary,
  },
  chipText: {
    fontSize: 12,
    color: theme.mediumGray,
    fontWeight: "600",
  },
  chipTextActive: {
    color: theme.white,
  },
  pdfList: {
    gap: 8,
    marginTop: 4,
  },
  pdfOption: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.lightGray,
    padding: 12,
    borderRadius: 8,
    gap: 8,
  },
  pdfOptionActive: {
    backgroundColor: theme.primary,
  },
  pdfOptionText: {
    fontSize: 13,
    fontWeight: "600",
    color: theme.darkGray,
  },
  pdfOptionTextActive: {
    color: theme.white,
  },
  pdfOptionSubtext: {
    fontSize: 11,
    color: theme.mediumGray,
    marginTop: 2,
  },
  emptyModalText: {
    fontSize: 12,
    color: theme.mediumGray,
    fontStyle: "italic",
    marginTop: 8,
  },
});
