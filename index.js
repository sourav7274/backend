require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const morgan = require("morgan");
const { google } = require("googleapis");

const app = express();
app.use(express.json());
app.use(cors());
app.use(morgan("dev"));

// ---------------- CONNECT DB ---------------- //
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected"))
  .catch((err) => console.error("DB Error:", err));

// ---------------- SCHEMAS ---------------- //
const Log = mongoose.model(
  "logs",
  new mongoose.Schema({
    event: String,
    payload: Object,
    timestamp: { type: Date, default: Date.now },
  })
);

const Notes = mongoose.model(
  "notes",
  new mongoose.Schema({
    videoId: String,
    note: String,
    createdAt: { type: Date, default: Date.now },
  })
);

// ---------------- LOG FUNCTION ---------------- //
async function logEvent(event, payload = {}) {
  await Log.create({ event, payload });
}

// ---------------- YOUTUBE AUTH CLIENT ---------------- //
function getYTClient() {
  const oauth2Client = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI
  );

  oauth2Client.setCredentials({
    access_token: process.env.YOUTUBE_ACCESS_TOKEN,
    refresh_token: process.env.YOUTUBE_REFRESH_TOKEN,
  });

  return google.youtube({
    version: "v3",
    auth: oauth2Client,
  });
}

// ---------------- ROUTES ---------------- //

// Root route
app.get('/', (req, res) => {
  res.json({
    message: 'Welcome to YouTube Video Manager API',
    endpoints: {
      auth: '/auth',
      video: '/video/:id',
      comment: '/video/:id/comment',
      reply: '/comment/:commentId/reply',
      notes: '/notes/:videoId'
    }
  });
});


app.get("/auth", (req, res) => {
  const oauth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI
  );

  const url = oauth.generateAuthUrl({
    access_type: "offline",
    scope: ["https://www.googleapis.com/auth/youtube.force-ssl"],
    prompt: "consent"
  });

  res.redirect(url);
});

app.get("/oauth/callback", async (req, res) => {
  const oauth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI
  );

  const { tokens } = await oauth.getToken(req.query.code);

  console.log("YOUR TOKENS:", tokens);

  res.send("Tokens logged in terminal. Copy them to .env");
});




// ***** 1️⃣ Fetch video details *****
app.get("/video/:id", async (req, res) => {
  try {
    const youtube = getYTClient();

    const response = await youtube.videos.list({
      part: "snippet,statistics",
      id: req.params.id,
    });

    await logEvent("FETCH_VIDEO_DETAILS", { videoId: req.params.id });

    res.json(response.data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ***** 2️⃣ Add comment *****
app.post("/video/:id/comment", async (req, res) => {
  try {
    const youtube = getYTClient();
    const { text } = req.body;

    const response = await youtube.commentThreads.insert({
      part: "snippet",
      requestBody: {
        snippet: {
          videoId: req.params.id,
          topLevelComment: { snippet: { textOriginal: text } },
        },
      },
    });

    await logEvent("ADD_COMMENT", { videoId: req.params.id, text });

    res.json(response.data);
  } catch (err) {
    console.log("YT ERROR:", err.errors || err.message);
    res.status(500).json({ error: err.message });
  }
});

// ***** 3️⃣ Reply to a comment *****
app.post("/comment/:commentId/reply", async (req, res) => {
  try {
    const youtube = getYTClient();
    const { text } = req.body;

    const response = await youtube.comments.insert({
      part: "snippet",
      requestBody: {
        snippet: {
          parentId: req.params.commentId,
          textOriginal: text,
        },
      },
    });

    await logEvent("REPLY_COMMENT", {
      commentId: req.params.commentId,
      text,
    });

    res.json(response.data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ***** 4️⃣ Delete a comment *****
app.delete("/comment/:commentId", async (req, res) => {
  try {
    const youtube = getYTClient();

    await youtube.comments.delete({
      id: req.params.commentId,
    });

    await logEvent("DELETE_COMMENT", { commentId: req.params.commentId });

    res.json({ success: true, message: "Comment deleted" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ***** 5️⃣ Update video title + description *****
app.patch("/video/:id", async (req, res) => {
  try {
    const youtube = getYTClient();
    const { title, description } = req.body;

    // 1️⃣ Fetch the existing video snippet
    const videoData = await youtube.videos.list({
      part: "snippet",
      id: req.params.id
    });

    if (!videoData.data.items.length) {
      return res.status(404).json({ error: "Video not found" });
    }

    const existingSnippet = videoData.data.items[0].snippet;

    // 2️⃣ Merge your updates into existing snippet
    const updatedSnippet = {
      ...existingSnippet,
      title: title || existingSnippet.title,
      description: description || existingSnippet.description
    };

    // 3️⃣ Send full snippet back to YouTube
    const response = await youtube.videos.update({
      part: "snippet",
      requestBody: {
        id: req.params.id,
        snippet: updatedSnippet
      }
    });

    await logEvent("EDIT_VIDEO", {
      videoId: req.params.id,
      title,
      description
    });

    res.json(response.data);

  } catch (err) {
    console.log("UPDATE ERROR:", err);
    res.status(500).json({ error: err.message });
  }
});


// ***** 6️⃣ Add notes *****
app.post("/notes/:videoId", async (req, res) => {
  try {
    const note = await Notes.create({
      videoId: req.params.videoId,
      note: req.body.note,
    });

    await logEvent("ADD_NOTE", note);

    res.json(note);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ***** 7️⃣ Get notes *****
app.get("/notes/:videoId", async (req, res) => {
  const notes = await Notes.find({ videoId: req.params.videoId });
  res.json(notes);
});

// ---------------- SERVER ---------------- //
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Local:   http://localhost:${PORT}`);
});
