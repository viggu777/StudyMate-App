import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  TextInput,
  Alert,
  StatusBar,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { signOut } from "firebase/auth";
import { auth } from "../firebase";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { getDailyGoal, getStreak } from "../utils/StudyStats";

const PINNED_TASK_KEY = "@StudyMate:pinnedTask";
const POMODORO_SESSIONS_KEY = "@StudyMate:pomodoro_sessions";

// --- Theme Colors (consistent with App.js) ---
const theme = {
  primary: "#2563eb",
  primaryLight: "#3b82f6",
  backgroundGradientEnd: "#f0f5ff", // A very light blue for the bottom of the gradient
  secondary: "#059669",
  lightGray: "#f3f4f6",
  mediumGray: "#6b7280",
  darkGray: "#1f2937",
  white: "#ffffff",
};

// --- Motivational Quotes ---
const motivationalQuotes = [
  {
    quote: "The secret of getting ahead is getting started.",
    author: "Mark Twain",
  },
  {
    quote: "It’s not whether you get knocked down, it’s whether you get up.",
    author: "Vince Lombardi",
  },
  {
    quote:
      "The future belongs to those who believe in the beauty of their dreams.",
    author: "Eleanor Roosevelt",
  },
  { quote: "Well done is better than well said.", author: "Benjamin Franklin" },
  { quote: "Strive for progress, not perfection.", author: "Unknown" },
];

export default function HomeScreen({ navigation }) {
  const user = auth.currentUser;
  const [pinnedTask, setPinnedTask] = useState("");
  const [taskInput, setTaskInput] = useState("");
  const [isEditingTask, setIsEditingTask] = useState(false);
  const [dailyQuote, setDailyQuote] = useState({ quote: "", author: "" });
  const [todayMinutes, setTodayMinutes] = useState(0);
  const [todaySessionCount, setTodaySessionCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [dailyGoal, setDailyGoal] = useState({ sessions: 5, minutes: 120 });

  useEffect(() => {
    const dayOfYear = Math.floor(
      (new Date() - new Date(new Date().getFullYear(), 0, 0)) /
        1000 /
        60 /
        60 /
        24,
    );
    setDailyQuote(motivationalQuotes[dayOfYear % motivationalQuotes.length]);

    const loadData = async () => {
      try {
        const task = await AsyncStorage.getItem(PINNED_TASK_KEY);
        if (task !== null) {
          setPinnedTask(task);
        }

        // Load today's stats
        const sessionsRaw = await AsyncStorage.getItem(POMODORO_SESSIONS_KEY);
        const sessions = sessionsRaw ? JSON.parse(sessionsRaw) : [];

        const today = new Date();
        const y = today.getFullYear();
        const m = today.getMonth();
        const d = today.getDate();

        let totalMinutes = 0;
        let sessionCount = 0;

        sessions.forEach((session) => {
          const sessionDate = new Date(session.start);
          if (
            sessionDate.getFullYear() === y &&
            sessionDate.getMonth() === m &&
            sessionDate.getDate() === d
          ) {
            totalMinutes += Math.round(session.duration / 60);
            sessionCount += 1;
          }
        });

        setTodayMinutes(totalMinutes);
        setTodaySessionCount(sessionCount);

        // Load goal and streak
        const goal = await getDailyGoal();
        setDailyGoal(goal);

        const streakData = await getStreak();
        setStreak(streakData.count);
      } catch (e) {
        console.error("Failed to load data.", e);
      }
    };
    loadData();
  }, []);

  const handleSavePinnedTask = async () => {
    if (!taskInput.trim() || taskInput.trim().length < 3) {
      Alert.alert("Task Too Short", "Please enter at least 3 characters.");
      return;
    }
    try {
      await AsyncStorage.setItem(PINNED_TASK_KEY, taskInput.trim());
      setPinnedTask(taskInput.trim());
      setTaskInput("");
      setIsEditingTask(false);
      Alert.alert("Success", "Your task has been pinned! ✅");
    } catch (e) {
      Alert.alert("Error", "Failed to save the task.");
      console.error("Failed to save pinned task.", e);
    }
  };

  const handleRemovePinnedTask = async () => {
    try {
      await AsyncStorage.removeItem(PINNED_TASK_KEY);
      setPinnedTask("");
      setTaskInput("");
      setIsEditingTask(false);
      Alert.alert("Success", "Task removed! 🗑️");
    } catch (e) {
      Alert.alert("Error", "Failed to remove task.");
      console.error("Failed to remove pinned task.", e);
    }
  };

  const handleEditTask = () => {
    setTaskInput(pinnedTask);
    setIsEditingTask(true);
  };

  const handleCancelEdit = () => {
    setTaskInput("");
    setIsEditingTask(false);
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Error signing out: ", error);
      Alert.alert("Error", "Failed to sign out.");
    }
  };

  return (
    <LinearGradient
      colors={[theme.primary, theme.backgroundGradientEnd]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="light-content" />

        {/* --- Simplified Header --- */}
        <View style={styles.header}>
          <Text style={styles.userName} numberOfLines={1}>
            Hello, {user?.displayName || "User"}
          </Text>
          <TouchableOpacity onPress={handleLogout} style={styles.logoutIcon}>
            <Ionicons name="log-out-outline" size={28} color={theme.white} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContainer}>
          <View style={styles.contentArea}>
            {/* Pinned Task Widget */}
            <View style={styles.widgetCard}>
              <Text style={styles.sectionTitle}>📌 Today's Pinned Task</Text>
              {pinnedTask && !isEditingTask ? (
                <View style={styles.pinnedTaskDisplay}>
                  <View style={styles.pinnedTaskContent}>
                    <Ionicons
                      name="checkmark-circle"
                      size={24}
                      color={theme.secondary}
                    />
                    <Text style={styles.pinnedTaskText}>{pinnedTask}</Text>
                  </View>
                  <View style={styles.pinnedTaskActions}>
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={handleEditTask}
                    >
                      <Ionicons
                        name="pencil-outline"
                        size={20}
                        color={theme.primary}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={handleRemovePinnedTask}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={20}
                        color={theme.primary}
                      />
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View>
                  <TextInput
                    style={styles.pinnedTaskInput}
                    placeholder="What's your main goal today?"
                    placeholderTextColor={theme.mediumGray}
                    value={taskInput}
                    onChangeText={setTaskInput}
                    multiline
                  />
                  <View style={styles.buttonRow}>
                    <TouchableOpacity
                      style={[styles.saveButton, { flex: 1 }]}
                      onPress={handleSavePinnedTask}
                    >
                      <Ionicons name="pin" size={18} color={theme.white} />
                      <Text style={styles.saveButtonText}>Pin Task</Text>
                    </TouchableOpacity>
                    {isEditingTask && (
                      <TouchableOpacity
                        style={[
                          styles.cancelButton,
                          { flex: 1, marginLeft: 8 },
                        ]}
                        onPress={handleCancelEdit}
                      >
                        <Text style={styles.cancelButtonText}>Cancel</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}
            </View>

            {/* Quote of the Day Widget */}
            <View style={styles.quoteCard}>
              <Text style={styles.quoteText}>“{dailyQuote.quote}”</Text>
              <Text style={styles.quoteAuthor}>- {dailyQuote.author}</Text>
            </View>
            {/* Study Stats Widget */}
            <View style={styles.statsCard}>
              <View style={styles.statRow}>
                <View style={styles.statItem}>
                  <Ionicons
                    name="time-outline"
                    size={28}
                    color={theme.primary}
                  />
                  <Text style={styles.statLabel}>Today's Focus</Text>
                  <Text style={styles.statValue}>{todayMinutes} min</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={28}
                    color={theme.secondary}
                  />
                  <Text style={styles.statLabel}>Sessions</Text>
                  <Text style={styles.statValue}>
                    {todaySessionCount}/{dailyGoal.sessions}
                  </Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                  <Text style={styles.fireEmoji}>🔥</Text>
                  <Text style={styles.statLabel}>Streak</Text>
                  <Text style={styles.statValue}>{streak} days</Text>
                </View>
              </View>
            </View>
            {/* Features Grid */}
            <View style={styles.featuresContainer}>
              <Text style={styles.sectionTitle}>Your Tools</Text>
              <View style={styles.grid}>
                <FeatureCard
                  iconName="timer-outline"
                  title="Pomodoro Timer"
                  onPress={() => navigation.navigate("Pomodoro")}
                />
                <FeatureCard
                  iconName="calendar-clear-outline"
                  title="Timetable"
                  onPress={() => navigation.navigate("Timetable")}
                />
                <FeatureCard
                  iconName="document-text-outline"
                  title="Quick Notes"
                  onPress={() => navigation.navigate("Notes")}
                />
                <FeatureCard
                  iconName="calculator-outline"
                  title="GPA Calculator"
                  onPress={() => navigation.navigate("GPA Calculator")}
                />
              </View>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

// Reusable component for feature cards using Ionicons
const FeatureCard = ({ iconName, title, onPress }) => (
  <TouchableOpacity style={styles.featureCard} onPress={onPress}>
    <Ionicons
      name={iconName}
      size={40}
      color={theme.primary}
      style={styles.cardIcon}
    />
    <Text style={styles.cardTitle}>{title}</Text>
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    paddingTop: Platform.OS === "android" ? StatusBar.currentHeight : 0,
  },
  scrollContainer: {
    paddingBottom: 40,
  },
  header: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  userName: {
    fontSize: 28,
    fontWeight: "bold",
    color: theme.white,
  },
  logoutIcon: {
    padding: 8,
  },
  contentArea: {
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  widgetCard: {
    marginBottom: 24,
    padding: 20,
    backgroundColor: "rgba(255, 255, 255, 0.9)", // Slightly transparent white
    borderRadius: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 8,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: "bold",
    marginBottom: 16,
    color: theme.darkGray,
  },
  pinnedTaskInput: {
    backgroundColor: theme.lightGray,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    marginBottom: 12,
    color: theme.darkGray,
  },
  saveButton: {
    backgroundColor: theme.primary,
    padding: 14,
    borderRadius: 10,
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  saveButtonText: {
    color: theme.white,
    fontWeight: "bold",
    fontSize: 16,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 8,
  },
  cancelButton: {
    backgroundColor: theme.mediumGray,
    padding: 14,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonText: {
    color: theme.white,
    fontWeight: "bold",
    fontSize: 16,
  },
  pinnedTaskDisplay: {
    backgroundColor: theme.lightGray,
    borderRadius: 12,
    padding: 16,
    borderLeftWidth: 4,
    borderLeftColor: theme.secondary,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  pinnedTaskContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pinnedTaskText: {
    fontSize: 16,
    fontWeight: "600",
    color: theme.darkGray,
    flex: 1,
  },
  pinnedTaskActions: {
    flexDirection: "row",
    gap: 8,
  },
  actionButton: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: theme.white,
    borderWidth: 1,
    borderColor: theme.primary,
  },
  quoteCard: {
    backgroundColor: "rgba(224, 231, 255, 0.9)", // Slightly transparent light blue
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    alignItems: "center",
  },
  quoteText: {
    fontSize: 16,
    color: theme.darkGray,
    fontStyle: "italic",
    textAlign: "center",
    marginBottom: 8,
  },
  quoteAuthor: {
    fontSize: 14,
    color: theme.mediumGray,
    fontWeight: "600",
  },
  statsCard: {
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    borderRadius: 16,
    padding: 20,
    marginBottom: 32,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 5,
  },
  statRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
  },
  statItem: {
    flex: 1,
    alignItems: "center",
  },
  statLabel: {
    fontSize: 12,
    color: theme.mediumGray,
    fontWeight: "600",
    marginTop: 8,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 18,
    fontWeight: "bold",
    color: theme.darkGray,
  },
  statDivider: {
    width: 1,
    height: 60,
    backgroundColor: theme.lightGray,
    marginHorizontal: 10,
  },
  fireEmoji: {
    fontSize: 28,
  },
  featuresContainer: {
    marginBottom: 24,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  featureCard: {
    width: "48%",
    aspectRatio: 1,
    backgroundColor: "rgba(255, 255, 255, 0.9)",
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 5,
  },
  cardIcon: {
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    color: theme.darkGray,
  },
});
