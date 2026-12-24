import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { auth } from "../firebase";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { getApiUrl } from "../config/networkConfig";
import {
  getUniqueSubjetsFromPDFs,
  getUnitsForSubject,
  getPDFsForSubjectAndUnit,
  getPDFStatistics,
} from "../utils/pdfGrouping";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { Linking, Platform } from "react-native";

const PDF_API_URL = getApiUrl("pdfs");

const theme = {
  primary: "#2563eb",
  primaryLight: "#3b82f6",
  secondary: "#059669",
  lightGray: "#f3f4f6",
  mediumGray: "#6b7280",
  darkGray: "#1f2937",
  white: "#ffffff",
  danger: "#ef4444",
  warning: "#f59e0b",
  backgroundGradientEnd: "#f0f5ff",
};

export default function PDFOrganizationScreen() {
  const [pdfs, setPdfs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [currentView, setCurrentView] = useState("subjects"); // 'subjects', 'units', 'pdfs'
  const [selectedSubject, setSelectedSubject] = useState(null);
  const [selectedUnit, setSelectedUnit] = useState(null);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      if (user) {
        loadPDFs();
      } else {
        setPdfs([]);
        setLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const loadPDFs = async () => {
    if (!auth.currentUser) return;
    setLoading(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(PDF_API_URL, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error("Failed to fetch PDFs");
      const data = await response.json();
      setPdfs(data);
    } catch (error) {
      console.error("Error loading PDFs:", error);
      Alert.alert("Error", "Could not load PDFs. Check your connection.");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenPDF = async (pdf) => {
    try {
      if (!auth.currentUser) throw new Error("Not signed in");
      if (!FileSystem.cacheDirectory) throw new Error("Storage unavailable");

      // Files are no longer public URLs — download with the auth token
      // from the owner-only endpoint, then open the local copy.
      const token = await auth.currentUser.getIdToken();
      const ext =
        (pdf.originalname || "").split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
        "bin";
      const localUri = `${FileSystem.cacheDirectory}studymate-${pdf._id}.${ext}`;
      const download = await FileSystem.downloadAsync(
        `${PDF_API_URL}/${pdf._id}/download`,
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
      console.error("Error opening PDF:", error);
      Alert.alert("Error", "Failed to open PDF");
    }
  };

  const handleDeletePDF = (pdf) => {
    Alert.alert("Delete PDF", "Are you sure you want to delete this PDF?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        onPress: async () => {
          try {
            const token = await auth.currentUser.getIdToken();
            const response = await fetch(`${PDF_API_URL}/${pdf._id}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!response.ok) throw new Error("Failed to delete PDF");
            Alert.alert("Success", "PDF deleted!");
            loadPDFs();
          } catch (error) {
            console.error("Error deleting PDF:", error);
            Alert.alert("Error", "Could not delete PDF.");
          }
        },
        style: "destructive",
      },
    ]);
  };

  // Subject View - Show all subjects
  const renderSubjectCard = ({ item: subject }) => {
    const subjectPDFs = pdfs.filter(
      (pdf) => (pdf.subject || "General") === subject,
    );
    const unitCount = new Set(
      subjectPDFs.map((pdf) => pdf.unit || "Uncategorized"),
    ).size;

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => {
          setSelectedSubject(subject);
          setCurrentView("units");
        }}
      >
        <View style={styles.cardHeader}>
          <Ionicons name="folder" size={40} color={theme.primary} />
          <View style={styles.cardContent}>
            <Text style={styles.cardTitle}>{subject}</Text>
            <Text style={styles.cardSubtitle}>
              {unitCount} unit{unitCount !== 1 ? "s" : ""} •{" "}
              {subjectPDFs.length} PDF{subjectPDFs.length !== 1 ? "s" : ""}
            </Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={24} color={theme.mediumGray} />
      </TouchableOpacity>
    );
  };

  // Units View - Show all units for a subject
  const renderUnitCard = ({ item: unit }) => {
    const unitPDFs = getPDFsForSubjectAndUnit(pdfs, selectedSubject, unit);

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => {
          setSelectedUnit(unit);
          setCurrentView("pdfs");
        }}
      >
        <View style={styles.cardHeader}>
          <Ionicons name="folders" size={40} color={theme.secondary} />
          <View style={styles.cardContent}>
            <Text style={styles.cardTitle}>{unit}</Text>
            <Text style={styles.cardSubtitle}>
              {unitPDFs.length} PDF{unitPDFs.length !== 1 ? "s" : ""}
            </Text>
          </View>
        </View>
        <Ionicons name="chevron-forward" size={24} color={theme.mediumGray} />
      </TouchableOpacity>
    );
  };

  // PDFs View - Show all PDFs for a unit
  const renderPDFCard = ({ item: pdf }) => (
    <View style={styles.pdfCard}>
      <View style={styles.pdfInfo}>
        <Ionicons name="document-text" size={32} color={theme.danger} />
        <View style={styles.pdfDetails}>
          <Text style={styles.pdfName} numberOfLines={2}>
            {pdf.originalname}
          </Text>
          <Text style={styles.pdfSize}>
            {(pdf.filesize / 1024 / 1024).toFixed(2)} MB
          </Text>
        </View>
      </View>
      <View style={styles.pdfActions}>
        <TouchableOpacity
          onPress={() => handleOpenPDF(pdf)}
          style={styles.pdfButton}
        >
          <Ionicons name="open-outline" size={20} color={theme.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => handleDeletePDF(pdf)}
          style={styles.pdfButton}
        >
          <Ionicons name="trash-outline" size={20} color={theme.danger} />
        </TouchableOpacity>
      </View>
    </View>
  );

  // Render subjects list
  const renderSubjectsView = () => {
    const subjects = getUniqueSubjetsFromPDFs(pdfs);

    return (
      <FlatList
        data={subjects}
        renderItem={renderSubjectCard}
        keyExtractor={(item) => item}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="folder-open" size={48} color={theme.mediumGray} />
            <Text style={styles.emptyText}>No PDFs uploaded yet</Text>
            <Text style={styles.emptySubtext}>
              Upload PDFs from the Notes screen to organize them here
            </Text>
          </View>
        }
      />
    );
  };

  // Render units list
  const renderUnitsView = () => {
    const units = getUnitsForSubject(pdfs, selectedSubject);

    return (
      <FlatList
        data={units}
        renderItem={renderUnitCard}
        keyExtractor={(item) => item}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="folder-open" size={48} color={theme.mediumGray} />
            <Text style={styles.emptyText}>No units in this subject</Text>
          </View>
        }
      />
    );
  };

  // Render PDFs list
  const renderPDFsView = () => {
    const unitPDFs = getPDFsForSubjectAndUnit(
      pdfs,
      selectedSubject,
      selectedUnit,
    );

    return (
      <FlatList
        data={unitPDFs}
        renderItem={renderPDFCard}
        keyExtractor={(item) => item._id}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons name="document-text" size={48} color={theme.mediumGray} />
            <Text style={styles.emptyText}>No PDFs in this unit</Text>
          </View>
        }
      />
    );
  };

  // Determine title based on current view
  const getTitle = () => {
    if (currentView === "subjects") return "📚 My Study PDFs";
    if (currentView === "units") return `📖 ${selectedSubject}`;
    return `📄 ${selectedUnit}`;
  };

  // Get header button
  const getHeaderButton = () => {
    if (currentView === "subjects") return null;
    return (
      <TouchableOpacity
        style={styles.backButton}
        onPress={() => {
          if (currentView === "units") {
            setCurrentView("subjects");
            setSelectedSubject(null);
          } else if (currentView === "pdfs") {
            setCurrentView("units");
            setSelectedUnit(null);
          }
        }}
      >
        <Ionicons name="chevron-back" size={24} color={theme.white} />
      </TouchableOpacity>
    );
  };

  // Render stats in header
  const stats = getPDFStatistics(pdfs);

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text>Loading PDFs...</Text>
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

        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerContent}>
            <Text style={styles.title}>{getTitle()}</Text>
            {currentView === "subjects" && pdfs.length > 0 && (
              <View style={styles.statsRow}>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>{stats.totalPDFs}</Text>
                  <Text style={styles.statValue}>PDFs</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>{stats.totalSubjects}</Text>
                  <Text style={styles.statValue}>Subjects</Text>
                </View>
                <View style={styles.stat}>
                  <Text style={styles.statLabel}>{stats.totalSizeGB}</Text>
                  <Text style={styles.statValue}>GB</Text>
                </View>
              </View>
            )}
          </View>
          {getHeaderButton()}
        </View>

        {/* Content based on view */}
        {currentView === "subjects" && renderSubjectsView()}
        {currentView === "units" && renderUnitsView()}
        {currentView === "pdfs" && renderPDFsView()}
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.white,
  },
  safeArea: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: theme.white,
  },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  headerContent: {
    flex: 1,
  },
  title: {
    fontSize: 26,
    fontWeight: "700",
    color: theme.white,
    marginBottom: 8,
  },
  statsRow: {
    flexDirection: "row",
    gap: 12,
  },
  stat: {
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
  },
  statLabel: {
    fontSize: 16,
    fontWeight: "700",
    color: theme.white,
  },
  statValue: {
    fontSize: 11,
    color: "rgba(255, 255, 255, 0.8)",
  },
  backButton: {
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    padding: 8,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  listContainer: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 12,
  },
  card: {
    backgroundColor: theme.white,
    borderRadius: 12,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  cardHeader: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  cardContent: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: theme.darkGray,
  },
  cardSubtitle: {
    fontSize: 13,
    color: theme.mediumGray,
    marginTop: 4,
  },
  pdfCard: {
    backgroundColor: theme.white,
    borderRadius: 12,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  pdfInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pdfDetails: {
    flex: 1,
  },
  pdfName: {
    fontSize: 14,
    fontWeight: "600",
    color: theme.darkGray,
  },
  pdfSize: {
    fontSize: 12,
    color: theme.mediumGray,
    marginTop: 4,
  },
  pdfActions: {
    flexDirection: "row",
    gap: 8,
  },
  pdfButton: {
    padding: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 40,
  },
  emptyText: {
    fontSize: 16,
    fontWeight: "600",
    color: theme.darkGray,
    marginTop: 12,
  },
  emptySubtext: {
    fontSize: 14,
    color: theme.mediumGray,
    marginTop: 6,
    textAlign: "center",
    paddingHorizontal: 20,
  },
});
