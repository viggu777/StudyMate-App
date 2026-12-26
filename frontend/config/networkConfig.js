/**
 * Network Configuration
 * Update LAPTOP_IP whenever your WiFi IP changes
 *
 * To find your IP:
 * Linux/Mac: hostname -I | awk '{print $1}'
 * Windows: ipconfig
 *
 * Metro in your last run was on exp://10.0.4.22:8081,
 * so your laptop IP is 10.0.4.22. The old value
 * (10.201.152.49) was stale — that is why EVERY backend
 * call failed with "Network request failed".
 */

// 🔧 UPDATE THIS IP WHEN YOUR WIFI CHANGES
// For Android Emulator: use 10.0.2.2 to access host machine
// For physical device: use your laptop's WiFi IP (see `hostname -I`)
const LAPTOP_IP = "192.168.55.106";
const BACKEND_PORT = 3001;

// Try to auto-detect the backend host from Expo's debugger host,
// so a WiFi/IP change doesn't break the app again.
// Falls back to LAPTOP_IP above.
let detectedIP = null;
try {
  // expo-constants is present transitively with Expo SDK 54
  const Constants = require("expo-constants").default;
  const hostUri =
    Constants?.expoConfig?.hostUri ||
    Constants?.manifest?.debuggerHost ||
    Constants?.manifest2?.extra?.expoClient?.hostUri ||
    null;
  if (hostUri && typeof hostUri === "string") {
    const host = hostUri.split(":")[0];
    if (host === "localhost" || host === "127.0.0.1") {
      // Dev client connected via adb reverse/USB on an emulator:
      // 10.0.2.2 is the emulator's alias for the host machine.
      detectedIP = "10.0.2.2";
    } else if (host && /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      // LAN IP (physical device on same Wi-Fi, or emulator NAT host)
      detectedIP = host;
    }
    // Tunnel hosts (e.g. ngrok) fall through to LAPTOP_IP fallback
  }
} catch (_) {
  // expo-constants not available — use LAPTOP_IP fallback
}

const HOST = detectedIP || LAPTOP_IP;
const BASE_URL = `http://${HOST}:${BACKEND_PORT}`;

// ✅ API Endpoints
export const API_ENDPOINTS = {
  timetable: `${BASE_URL}/api/timetable`,
  notes: `${BASE_URL}/api/notes`,
  pdfs: `${BASE_URL}/api/pdfs`,
  user: `${BASE_URL}/api/user`,
  chat: `${BASE_URL}/api/chat`,
  base: BASE_URL,
};

// 🎯 Helper function to get any endpoint
export const getApiUrl = (endpoint) => {
  return API_ENDPOINTS[endpoint] || null;
};

export default API_ENDPOINTS;
