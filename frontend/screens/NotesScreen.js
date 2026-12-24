import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Modal,
  TextInput,
  TouchableOpacity,
  Pressable,
  Alert,
  ActivityIndicator,
  Platform,
  StatusBar,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth } from "../firebase";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Linking } from "react-native";
import { getApiUrl } from "../config/networkConfig";

// ✅ Backend API URLs from centralized config
const FILES_API_URL = getApiUrl("pdfs"); // Now handles all file types

// --- Theme Colors (consistent with App.js) ---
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

export default function NotesScreen() {
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadModalVisible, setUploadModalVisible] = useState(false);
  const [uploadData, setUploadData] = useState({
    subject: "",
    unit: "",
  });
  const [availableSubjects, setAvailableSubjects] = useState([]);
  const [expandedSubjects, setExpandedSubjects] = useState({});

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        loadFiles();
      } else {
        setFiles([]);
        setLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const loadFiles = async () => {
    if (!auth.currentUser) return;
    setLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(FILES_API_URL, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error("Failed to fetch files");
      const data = await response.json();
      setFiles(data);

      // Extract unique subjects
      const subjects = [
        ...new Set(data.map((file) => file.subject || "General")),
      ];
      setAvailableSubjects(subjects.sort());
    } catch (error) {
      console.error("Error loading files:", error);
      const isNetwork = String(error?.message || "").includes("Network request failed");
      Alert.alert(
        "Error",
        isNetwork
          ? `Could not reach backend at ${FILES_API_URL}. Check backend is running and LAPTOP_IP in config/networkConfig.js matches 'hostname -I'.`
          : "Could not load files. Please check your connection.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleUploadFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "*/*", // Allow all file types
      });

      if (result.canceled) return;

      // Open modal to get subject/unit before uploading
      const { uri, name, mimeType } = result.assets[0];
      setUploadData({
        subject: "",
        unit: "",
        uri,
        name,
        mimeType: mimeType || "application/octet-stream",
      });
      setUploadModalVisible(true);
    } catch (error) {
      console.error("Error selecting file:", error);
      Alert.alert("Error", "Failed to select file. Please try again.");
    }
  };

  const handleConfirmUpload = async () => {
    try {
      if (!uploadData.subject.trim() || !uploadData.unit.trim()) {
        Alert.alert("Error", "Please enter both subject and unit.");
        return;
      }

      setUploading(true);

      const formData = new FormData();
      formData.append("pdf", {
        uri: uploadData.uri,
        name: uploadData.name,
        type: uploadData.mimeType,
      });
      formData.append("subject", uploadData.subject.trim());
      formData.append("unit", uploadData.unit.trim());

      const token = await auth.currentUser.getIdToken();
      const response = await fetch(FILES_API_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      if (!response.ok) {
        let serverMsg = "Failed to upload file";
        try {
          const errorData = await response.text();
          console.error("Upload error response:", errorData);
          // Try to extract backend JSON message
          try {
            const parsed = JSON.parse(errorData);
            if (parsed.message) serverMsg = parsed.message;
          } catch (_) {
            if (errorData) serverMsg = errorData.slice(0, 300);
          }
        } catch (_) {}
        throw new Error(serverMsg);
      }

      const uploaded = await response.json();
      if (uploaded && uploaded.status === "failed") {
        Alert.alert(
          "Uploaded with warning",
          "File was saved but text extraction / AI indexing failed. It will still open, but 'Ask my PDFs' may not find it. Check backend logs / HF_API_KEY.",
        );
      } else {
        Alert.alert("Success", "File uploaded successfully!");
      }
      setUploadModalVisible(false);
      setUploadData({ subject: "", unit: "" });
      loadFiles();
    } catch (error) {
      console.error("Error uploading file:", error);
      Alert.alert("Error", "Failed to upload file. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteFile = (file) => {
    Alert.alert("Delete File", "Are you sure you want to delete this file?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        onPress: async () => {
          try {
            const token = await auth.currentUser.getIdToken();
            const response = await fetch(`${FILES_API_URL}/${file._id}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!response.ok) throw new Error("Failed to delete file");
            Alert.alert("Success", "File deleted!");
            loadFiles();
          } catch (error) {
            console.error("Error deleting file:", error);
            Alert.alert("Error", "Could not delete file.");
          }
        },
        style: "destructive",
      },
    ]);
  };

  const handleOpenFile = async (file) => {
    try {
      if (!auth.currentUser) throw new Error("Not signed in");
      if (!FileSystem.cacheDirectory) throw new Error("Storage unavailable");

      // Files are no longer public URLs — download with the auth token
      // from the owner-only endpoint, then open the local copy.
      const token = await auth.currentUser.getIdToken();
      const ext =
        (file.originalname || "").split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
        "bin";
      const localUri = `${FileSystem.cacheDirectory}studymate-${file._id}.${ext}`;
      const download = await FileSystem.downloadAsync(
        `${FILES_API_URL}/${file._id}/download`,
        localUri,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (download.status !== 200) {
        throw new Error(`Download failed (${download.status})`);
      }

      // Android apps cannot open file:// URIs — use a content:// URI and a
      // VIEW intent. iOS can open the local file URL directly.
      if (Platform.OS === "android") {
        const contentUri = await FileSystem.getContentUriAsync(download.uri);
        await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
          data: contentUri,
          flags: 1,
          type: download.mimeType || undefined,
        });
      } else {
        await Linking.openURL(download.uri);
      }
    } catch (error) {
      console.error("Error opening file:", error);
      Alert.alert("Error", "Failed to open file");
    }
  };

  const getFileIcon = (filename) => {
    if (!filename || typeof filename !== "string") {
      return { name: "document-outline", color: theme.mediumGray };
    }

    const extension = filename.split(".").pop().toLowerCase();

    // PDF
    if (extension === "pdf")
      return { name: "document-text", color: theme.danger };
    // Images
    if (["jpg", "jpeg", "png", "gif", "webp"].includes(extension))
      return { name: "image", color: "#f59e0b" };
    // Documents
    if (["doc", "docx", "txt"].includes(extension))
      return { name: "document", color: "#3b82f6" };
    // Sheets
    if (["xls", "xlsx", "csv"].includes(extension))
      return { name: "grid", color: "#059669" };
    // Presentations
    if (["ppt", "pptx"].includes(extension))
      return { name: "TV", color: "#f43f5e" };
    // Archives
    if (["zip", "rar", "7z"].includes(extension))
      return { name: "folder", color: "#8b5cf6" };
    // Default
    return { name: "document-outline", color: theme.mediumGray };
  };

  const getOrganizedFiles = () => {
    const organized = {};
    files.forEach((file) => {
      const subject = file.subject || "General";
      const unit = file.unit || "Uncategorized";

      if (!organized[subject]) {
        organized[subject] = {};
      }
      if (!organized[subject][unit]) {
        organized[subject][unit] = [];
      }
      organized[subject][unit].push(file);
    });
    return organized;
  };

  const toggleSubject = (subject) => {
    setExpandedSubjects((prev) => ({
      ...prev,
      [subject]: !prev[subject],
    }));
  };

  const renderFile = (item) => {
    const icon = getFileIcon(item.originalname || item.filename || "file");
    const sizeInMB = item.filesize
      ? (item.filesize / 1024 / 1024).toFixed(2)
      : "0";
    const displayName = item.originalname || item.filename || "Unknown file";

    return (
      <View key={item._id} style={styles.fileCard}>
        <View style={styles.fileInfo}>
          <Ionicons name={icon.name} size={28} color={icon.color} />
          <View style={styles.fileDetails}>
            <Text style={styles.fileName} numberOfLines={2}>
              {displayName}
            </Text>
            <Text style={styles.fileSize}>{sizeInMB} MB</Text>
          </View>
        </View>
        <View style={styles.fileActions}>
          <TouchableOpacity
            onPress={() => handleOpenFile(item)}
            style={styles.fileButton}
          >
            <Ionicons name="open-outline" size={18} color={theme.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => handleDeleteFile(item)}
            style={styles.fileButton}
          >
            <Ionicons name="trash-outline" size={18} color={theme.danger} />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderOrganizedFiles = () => {
    const organized = getOrganizedFiles();

    if (Object.keys(organized).length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <Ionicons name="folder-open" size={48} color={theme.mediumGray} />
          <Text style={styles.emptyText}>No files uploaded yet</Text>
          <Text style={styles.emptySubtext}>
            Tap "Upload" to add study files (PDFs, docs, images, etc.)
          </Text>
        </View>
      );
    }

    return Object.entries(organized).map(([subject, units]) => (
      <View key={subject} style={styles.subjectSection}>
        <TouchableOpacity
          onPress={() => toggleSubject(subject)}
          style={styles.subjectHeader}
        >
          <Ionicons
            name={
              expandedSubjects[subject] ? "chevron-down" : "chevron-forward"
            }
            size={24}
            color={theme.primary}
          />
          <Text style={styles.subjectTitle}>{subject}</Text>
          <Text style={styles.fileCount}>
            {Object.values(units).reduce((sum, files) => sum + files.length, 0)}{" "}
            files
          </Text>
        </TouchableOpacity>

        {expandedSubjects[subject] && (
          <View style={styles.unitsContainer}>
            {Object.entries(units).map(([unit, unitFiles]) => (
              <View key={unit} style={styles.unitSection}>
                <Text style={styles.unitTitle}>{unit}</Text>
                <View style={styles.filesInUnit}>
                  {unitFiles.map((file) => renderFile(file))}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    ));
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text>Loading Files...</Text>
      </View>
    );
  }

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
        <View style={styles.header}>
          <Text style={styles.title}>📁 Study Files</Text>
          <TouchableOpacity
            style={[styles.addButton, styles.uploadButton]}
            onPress={handleUploadFile}
            disabled={uploading}
          >
            <Ionicons
              name={uploading ? "hourglass" : "cloud-upload"}
              size={22}
              color={theme.white}
            />
            <Text style={styles.addButtonText}>
              {uploading ? "Uploading..." : "Upload"}
            </Text>
          </TouchableOpacity>
        </View>
        <ScrollView
          contentContainerStyle={styles.listContainer}
          showsVerticalScrollIndicator={false}
        >
          {renderOrganizedFiles()}
        </ScrollView>

        {/* File Upload Organization Modal */}
        <Modal
          animationType="slide"
          transparent={true}
          visible={uploadModalVisible}
          onRequestClose={() => setUploadModalVisible(false)}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => setUploadModalVisible(false)}
          >
            <Pressable style={styles.modalContent} onPress={() => {}}>
              <Text style={styles.modalTitle}>Organize File</Text>
              <Text style={styles.modalSubtitle}>{uploadData.name}</Text>

              {/* Subject Selection */}
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Subject</Text>
                {availableSubjects.length > 0 && (
                  <View style={styles.subjectList}>
                    {availableSubjects.map((subject) => (
                      <TouchableOpacity
                        key={subject}
                        style={[
                          styles.tagButton,
                          uploadData.subject === subject &&
                            styles.tagButtonActive,
                        ]}
                        onPress={() =>
                          setUploadData({ ...uploadData, subject })
                        }
                      >
                        <Text
                          style={[
                            styles.tagButtonText,
                            uploadData.subject === subject &&
                              styles.tagButtonTextActive,
                          ]}
                        >
                          {subject}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                <TextInput
                  style={styles.input}
                  placeholder="Or enter new subject..."
                  value={uploadData.subject}
                  onChangeText={(text) =>
                    setUploadData({ ...uploadData, subject: text })
                  }
                />
              </View>

              {/* Unit Input */}
              <View style={styles.inputGroup}>
                <Text style={styles.label}>Unit</Text>
                <TextInput
                  style={styles.input}
                  placeholder="E.g., Chapter 1, Module A, Week 3..."
                  value={uploadData.unit}
                  onChangeText={(text) =>
                    setUploadData({ ...uploadData, unit: text })
                  }
                />
              </View>

              {/* Action Buttons */}
              <View style={styles.buttonRow}>
                <TouchableOpacity
                  style={[styles.button, styles.saveButton]}
                  onPress={handleConfirmUpload}
                  disabled={uploading}
                >
                  <Text style={styles.buttonText}>
                    {uploading ? "Uploading..." : "Upload"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.button, styles.cancelButton]}
                  onPress={() => {
                    setUploadModalVisible(false);
                    setUploadData({ subject: "", unit: "" });
                  }}
                  disabled={uploading}
                >
                  <Text style={styles.buttonText}>Cancel</Text>
                </TouchableOpacity>
              </View>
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
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: theme.lightGray,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 15,
    backgroundColor: "transparent",
  },
  title: { fontSize: 24, fontWeight: "bold", color: theme.white },
  addButton: {
    flexDirection: "row",
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  uploadButton: {
    backgroundColor: "rgba(255, 255, 255, 0.25)",
  },
  addButtonText: { color: theme.white, fontWeight: "bold", marginLeft: 5 },
  listContainer: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 20 },

  // Subject & Unit Organization
  subjectSection: {
    marginBottom: 16,
    backgroundColor: "rgba(255, 255, 255, 0.95)",
    borderRadius: 10,
    overflow: "hidden",
  },
  subjectHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: "rgba(37, 99, 235, 0.08)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(37, 99, 235, 0.2)",
  },
  subjectTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: theme.darkGray,
    flex: 1,
    marginLeft: 8,
  },
  fileCount: {
    fontSize: 12,
    color: theme.mediumGray,
    backgroundColor: theme.lightGray,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  unitsContainer: {
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  unitSection: {
    marginBottom: 16,
  },
  unitTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.mediumGray,
    marginBottom: 10,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  filesInUnit: {
    gap: 8,
  },

  // File Card
  fileCard: {
    backgroundColor: theme.white,
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderLeftWidth: 4,
    borderLeftColor: theme.primary,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  fileInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  fileDetails: {
    flex: 1,
  },
  fileName: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.darkGray,
    marginBottom: 3,
  },
  fileSize: {
    fontSize: 11,
    color: theme.mediumGray,
  },
  fileActions: {
    flexDirection: "row",
    gap: 6,
  },
  fileButton: {
    padding: 6,
    borderRadius: 6,
    backgroundColor: theme.lightGray,
  },
  emptyContainer: {
    marginTop: 100,
    alignItems: "center",
  },
  emptyText: {
    textAlign: "center",
    color: theme.darkGray,
    fontSize: 16,
    fontWeight: "500",
    marginTop: 12,
  },
  emptySubtext: {
    textAlign: "center",
    color: theme.mediumGray,
    fontSize: 13,
    marginTop: 6,
    paddingHorizontal: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "flex-end",
  },
  modalContent: {
    backgroundColor: theme.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 25,
    paddingBottom: 40,
    maxHeight: "80%",
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: theme.darkGray,
    marginBottom: 8,
  },
  modalSubtitle: {
    fontSize: 13,
    color: theme.mediumGray,
    marginBottom: 20,
    fontStyle: "italic",
  },
  inputGroup: {
    marginBottom: 20,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.darkGray,
    marginBottom: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.lightGray,
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    backgroundColor: theme.lightGray,
  },
  subjectList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  tagButton: {
    backgroundColor: theme.lightGray,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "transparent",
  },
  tagButtonActive: {
    backgroundColor: theme.primary,
    borderColor: theme.primary,
  },
  tagButtonText: {
    fontSize: 13,
    color: theme.mediumGray,
    fontWeight: "500",
  },
  tagButtonTextActive: {
    color: theme.white,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 20,
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  saveButton: {
    backgroundColor: theme.primary,
  },
  cancelButton: {
    backgroundColor: theme.lightGray,
  },
  buttonText: {
    color: theme.white,
    fontWeight: "bold",
    fontSize: 14,
  },
});
