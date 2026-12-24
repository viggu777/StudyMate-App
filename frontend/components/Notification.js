import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform, LogBox } from "react-native";

// Suppress expo-notifications SDK 53+ Expo Go warnings
LogBox.ignoreLogs([
  "expo-notifications: Android Push notifications",
  "expo-notifications` functionality is not fully supported in Expo Go",
]);

export default function useNotifications() {
  const notificationListener = useRef();
  const responseListener = useRef();

  useEffect(() => {
    registerForPushNotificationsAsync().catch((error) => {
      console.warn(
        "Push notifications not available in Expo Go SDK 54:",
        error,
      );
    });

    notificationListener.current =
      Notifications.addNotificationReceivedListener((notification) => {
        console.log("Notification Received:", notification);
      });

    responseListener.current =
      Notifications.addNotificationResponseReceivedListener((response) => {
        console.log(
          "Notification Response Received, Data:",
          response.notification.request.content.data,
        );
      });

    // ✅ FIX: Use unsubscribe method instead of removeNotificationSubscription
    return () => {
      if (notificationListener.current) {
        notificationListener.current.remove();
      }
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, []); // Empty dependency array ensures this runs only once.

  return {
    scheduleLocalNotification,
    cancelScheduledNotification,
  };
}

async function registerForPushNotificationsAsync() {
  try {
    // Setup Android notification channel first (required for local notifications)
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "default",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#FF231F7C",
      });
    }

    // Request notification permissions (works in Expo Go SDK 54)
    const { status: existingStatus } =
      await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== "granted") {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      console.warn("Notification permissions not granted.");
      return false;
    }

    // Verify we're on a physical device for local notifications
    if (!Device.isDevice) {
      console.warn("Local notifications require a physical device.");
      return false;
    }

    return true;
  } catch (error) {
    console.warn("Error setting up notifications:", error);
    return false;
  }
}

async function scheduleLocalNotification(seconds, content) {
  try {
    // Verify permissions are still granted before scheduling
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") {
      console.warn(
        "Notification permissions not granted, skipping notification",
      );
      return null;
    }

    const notificationId = await Notifications.scheduleNotificationAsync({
      content: {
        ...content,
        sound: true,
      },
      trigger: {
        type: "timeInterval",
        seconds: Math.max(1, seconds),
      },
    });
    return notificationId;
  } catch (error) {
    console.warn("Error scheduling notification:", error);
    return null;
  }
}

async function cancelScheduledNotification(notificationId) {
  try {
    if (notificationId) {
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    }
  } catch (error) {
    console.warn("Error canceling notification:", error);
  }
}
