import AsyncStorage from "@react-native-async-storage/async-storage";

// Storage keys for stats
const DAILY_GOAL_KEY = "@StudyMate:dailyGoal";
const STREAK_KEY = "@StudyMate:streak";
const LAST_ACTIVE_DATE_KEY = "@StudyMate:lastActiveDate";

// ✅ Get daily goal (default: 5 sessions or 120 minutes)
export const getDailyGoal = async () => {
  try {
    const goal = await AsyncStorage.getItem(DAILY_GOAL_KEY);
    return goal ? JSON.parse(goal) : { sessions: 5, minutes: 120 };
  } catch (e) {
    console.warn("Error loading daily goal:", e);
    return { sessions: 5, minutes: 120 };
  }
};

// ✅ Set daily goal
export const setDailyGoal = async (sessions, minutes) => {
  try {
    await AsyncStorage.setItem(
      DAILY_GOAL_KEY,
      JSON.stringify({ sessions, minutes }),
    );
  } catch (e) {
    console.warn("Error saving daily goal:", e);
  }
};

// ✅ Get current streak
export const getStreak = async () => {
  try {
    const streak = await AsyncStorage.getItem(STREAK_KEY);
    const lastDate = await AsyncStorage.getItem(LAST_ACTIVE_DATE_KEY);
    return {
      count: streak ? parseInt(streak) : 0,
      lastActiveDate: lastDate ? new Date(lastDate) : null,
    };
  } catch (e) {
    console.warn("Error loading streak:", e);
    return { count: 0, lastActiveDate: null };
  }
};

// ✅ Update streak (call when a session is completed)
export const updateStreak = async () => {
  try {
    const { count, lastActiveDate } = await getStreak();
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let newStreakCount = count;

    // If last active was today, keep streak same
    if (lastActiveDate) {
      lastActiveDate.setHours(0, 0, 0, 0);
      const daysDiff = Math.floor(
        (today.getTime() - lastActiveDate.getTime()) / (1000 * 60 * 60 * 24),
      );

      if (daysDiff === 1) {
        // Yesterday was last active, increment streak
        newStreakCount = count + 1;
      } else if (daysDiff > 1) {
        // Streak broken, start over
        newStreakCount = 1;
      }
      // If daysDiff === 0, it's today, so don't increment
    } else {
      // First session ever
      newStreakCount = 1;
    }

    await AsyncStorage.setItem(STREAK_KEY, newStreakCount.toString());
    await AsyncStorage.setItem(LAST_ACTIVE_DATE_KEY, today.toISOString());

    return newStreakCount;
  } catch (e) {
    console.warn("Error updating streak:", e);
    return 0;
  }
};

// ✅ Get today's stats (minutes and sessions)
export const getTodayStats = async (sessionsArray) => {
  try {
    const today = new Date();
    const y = today.getFullYear();
    const m = today.getMonth();
    const d = today.getDate();

    let totalMinutes = 0;
    let sessionCount = 0;

    sessionsArray.forEach((session) => {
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

    return { totalMinutes, sessionCount };
  } catch (e) {
    console.warn("Error calculating today stats:", e);
    return { totalMinutes: 0, sessionCount: 0 };
  }
};
