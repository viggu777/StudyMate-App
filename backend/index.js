const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const connectDB = require("./config/db.js");
const admin = require("firebase-admin");

dotenv.config();
connectDB();

const serviceAccount = require("./config/serviceAccountKey.json");
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// NOTE: uploaded files are intentionally NOT served statically here.
// They are only reachable via GET /api/pdfs/:id/download (authenticated,
// owner-only) so study files cannot be fetched by guessing filenames.

// --- Import Routes ---
const timetableRoutes = require("./routes/timetable.js");
const noteRoutes = require("./routes/notes.js");
const pdfRoutes = require("./routes/pdf.js"); // ✅ Import PDF routes
const chatRoutes = require("./routes/chat.js"); // ✅ Import chat routes

// --- Use Routes ---
app.use("/api/timetable", timetableRoutes);
app.use("/api/notes", noteRoutes);
app.use("/api/pdfs", pdfRoutes); // ✅ Register PDF routes
app.use("/api/chat", chatRoutes); // ✅ Register chat routes

// Listen on all network interfaces
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `✅ Backend server is running on port ${PORT} and is accessible on your network.`,
  );
});
