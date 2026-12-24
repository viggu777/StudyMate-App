# StudyMate 📱🎓

An AI-powered study companion app for students — Pomodoro focus timer, weekly
timetable, organized study files, and a chat assistant that can answer
questions grounded in **your own uploaded PDFs**.

Built with **React Native (Expo)** on the frontend and **Node.js + Express +
MongoDB Atlas** on the backend, with **Firebase Authentication** and a
**Retrieval-Augmented Generation (RAG)** pipeline powered by Google Gemini.

## ✨ Features

- **🔐 Authentication** — Email/password sign-up and login with Firebase Auth;
  every API request is verified with a Firebase ID token.
- **⏱️ Pomodoro Timer** — Configurable work / short-break / long-break
  durations and cycles, local notifications, daily session goals, streaks and
  session history (stored on-device).
- **📅 Timetable** — Mon–Fri weekly grid; add, edit and delete classes.
  Synced to MongoDB per user.
- **📁 Study Files** — Upload PDFs, images, documents, spreadsheets, slides or
  archives (max 10 MB), organized by **Subject → Unit**. Files are downloaded
  through an authenticated, owner-only endpoint — never public URLs.
- **💬 AI Study Assistant**
  - Answers timetable and productivity questions from your real data.
  - Optional **"Ask my PDFs" (RAG) mode:** uploaded PDFs are text-extracted,
    chunked and embedded (Gemini). Questions retrieve the most relevant chunks
    (Atlas Vector Search, with an automatic cosine-similarity fallback) and
    answer with **source citations**. Math is rendered with KaTeX.
- **🎓 GPA Calculator** — Weighted GPA from credits × grade points.

## 🛠️ Tech Stack

| Layer                | Technologies                                                                 |
| -------------------- | ---------------------------------------------------------------------------- |
| **Frontend**         | React Native 0.81, Expo SDK 54, React Navigation, Firebase Auth, AsyncStorage, expo-notifications, expo-document-picker, KaTeX (WebView) |
| **Backend**          | Node.js, Express 5, Mongoose, Firebase Admin SDK, Multer, pdf-parse         |
| **AI / RAG**         | Google Gemini (`gemini-embedding-001`, `gemini-flash-latest`) · Hugging Face fallback · MongoDB vector storage |
| **Database**         | MongoDB Atlas                                                                |

## 🏗️ Architecture

```mermaid
flowchart LR
    App["📱 Expo App<br/>(React Native)"] -->|REST + Firebase token| API["Express API<br/>:3001"]
    API --> Mongo[("MongoDB Atlas")]
    API --> Disk[("uploads/<br/>study files")]
    API -->|embeddings + answers| Gemini["Google Gemini API"]
    API -.->|fallback| HF["Hugging Face API"]
```

## 📂 Project Structure

```
StudyMate/
├── frontend/                 # Expo / React Native app
│   ├── App.js                # Auth gate + bottom-tab navigation
│   ├── firebase.js           # Firebase client config
│   ├── config/
│   │   └── networkConfig.js  # Backend base URL (update LAPTOP_IP if needed)
│   ├── screens/              # Home, Pomodoro, Timetable, Notes (Files),
│   │                         # Chat, GPA Calculator, Login, Register
│   ├── components/           # MathText (KaTeX), notifications, typing dots
│   └── utils/                # Study stats (AsyncStorage), PDF grouping
└── backend/                  # Node.js + Express API
    ├── index.js              # Server entrypoint (port 3001)
    ├── config/               # Mongo connection, Firebase service account
    ├── middleware/           # Firebase token verification
    ├── models/               # TimetableEntry, PDF, PDFChunk, Note
    ├── routes/               # timetable, pdfs, notes, chat
    └── services/rag/         # pdfParser → chunker → embeddings →
                              # vectorStore → generator (LLM)
```

## 🚀 Getting Started

### Prerequisites

- Node.js 18+
- MongoDB Atlas cluster
- Firebase project (Auth enabled; a service-account key for the backend)
- Gemini API key — free at [Google AI Studio](https://aistudio.google.com/apikey)
  (Hugging Face is supported as a fallback provider)

### Backend

```bash
cd backend
npm install

# Configure environment + Firebase admin credentials
cp .env.example .env                                  # fill in your values
cp config/serviceAccountKey.example.json config/serviceAccountKey.json

npm start   # listens on 0.0.0.0:3001
```

### Frontend

```bash
cd frontend
npm install
npx expo start        # scan the QR code with Expo Go
```

> **Local-network note:** set `LAPTOP_IP` in `frontend/config/networkConfig.js`
> to your computer's LAN IP (e.g. from `ipconfig` / `hostname -I`). The app
> auto-detects the Expo host when possible, but the phone and computer must be
> on the same Wi-Fi.

### Environment variables (`backend/.env`)

| Variable                | Purpose                                             |
| ----------------------- | --------------------------------------------------- |
| `MONGO_URI`             | MongoDB Atlas connection string                     |
| `PORT`                  | Backend port (default `3001`)                       |
| `GEMINI_API_KEY`        | Google AI Studio key (recommended, free tier)       |
| `EMBEDDING_PROVIDER` / `LLM_PROVIDER` | `gemini` (default) or `hf` fallback   |
| `GEMINI_EMBEDDING_MODEL`, `GEMINI_LLM_MODEL`, `VECTOR_DIMENSIONS` | Model + embedding size (768 for Gemini) |
| `HF_API_KEY`, `HF_EMBEDDING_MODEL`, `HF_LLM_MODEL` | Legacy Hugging Face fallback          |
| `RAG_TOP_K`, `RAG_CHUNK_SIZE`, `RAG_CHUNK_OVERLAP`, `RAG_MAX_CONTEXT_CHARS`, `RAG_MIN_SCORE` | Optional RAG tuning |

No Atlas Vector Search index? No problem — retrieval automatically falls back
to in-memory cosine similarity over your chunks.

## 📡 API Overview

All endpoints require an `Authorization: Bearer <Firebase ID token>` header.

| Method & path                        | Description                                  |
| ------------------------------------ | -------------------------------------------- |
| `GET/POST/PUT/DELETE /api/timetable` | Weekly timetable (per user, MongoDB)         |
| `GET /api/pdfs`                      | List uploaded study files                    |
| `POST /api/pdfs`                     | Upload file (`pdf`, `subject`, `unit`)       |
| `GET /api/pdfs/:id/download`         | Download a file (owner only)                 |
| `DELETE /api/pdfs/:id`               | Delete file + its RAG chunks                 |
| `POST /api/chat`                     | Assistant reply (`message`, `studySessions`, optional `useRAG` + `filters`) |
| `GET/POST/PUT/DELETE /api/notes`     | Legacy notes API                             |

## 📝 Notes & Limitations

- Pomodoro statistics, streaks and GPA entries are stored **locally on the
  device** (AsyncStorage); timetable and files are synced to the backend.
- With "Ask my PDFs" **off**, the assistant uses rule-based responses from your
  timetable/session data; turn it **on** for LLM-generated, PDF-grounded answers.
- This project is set up for local/LAN development (Expo Go + local backend).

---

Built as a mini-project with Expo, Firebase, MongoDB Atlas and Gemini.
