require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const cors = require("cors");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
// Serve static files - try multiple possible locations

// Find the correct frontend directory
let frontendDir = "."; // Default: same directory as server.js
const possiblePaths = [
    "..",           // Parent directory (if backend/ is inside project folder)
    "../frontend",  // Common frontend folder
    "../public",    // Common public folder
    path.join(__dirname, ".."),  // Parent of backend folder
    path.join(__dirname, "../frontend"),
    path.join(__dirname, "../public")
];

for (const testPath of possiblePaths) {
    if (fs.existsSync(path.join(testPath, "index.html"))) {
        frontendDir = testPath;
        console.log(`📁 Found frontend files at: ${path.resolve(testPath)}`);
        break;
    }
}

app.use(express.static(frontendDir));

// Explicitly serve index.html at root
app.get("/", (req, res) => {
    const indexPath = path.join(frontendDir, "index.html");
    if (fs.existsSync(indexPath)) {
        res.sendFile(path.resolve(indexPath));
    } else {
        res.status(404).send("index.html not found. Please ensure frontend files are in the correct location.");
    }
});


const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Simple in-memory rate limiter to avoid hitting Gemini API limits
const requestQueue = [];
let lastRequestTime = 0;
const MIN_REQUEST_INTERVAL = 4000; // 4 seconds between requests (15 RPM max for free tier)

async function processQueue() {
  if (requestQueue.length === 0) return;

  const now = Date.now();
  const timeSinceLastRequest = now - lastRequestTime;

  if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
    setTimeout(processQueue, MIN_REQUEST_INTERVAL - timeSinceLastRequest);
    return;
  }

  const { prompt, resolve, reject } = requestQueue.shift();
  lastRequestTime = Date.now();

  try {
    const result = await generateWithRetry(prompt);
    resolve(result);
  } catch (err) {
    reject(err);
  }

  // Process next request in queue
  if (requestQueue.length > 0) {
    setTimeout(processQueue, MIN_REQUEST_INTERVAL);
  }
}

function queueRequest(prompt) {
  return new Promise((resolve, reject) => {
    requestQueue.push({ prompt, resolve, reject });
    if (requestQueue.length === 1) {
      processQueue();
    }
  });
}

async function generateWithRetry(prompt, retries = 2, delay = 2000) {
  // Fallback models ordered by availability (free tier friendly)
  // gemini-3.1-flash-lite is GA as of May 2026 and has higher rate limits (30 RPM)
  const models = ["gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-3.5-flash"];

  for (let i = 0; i < models.length; i++) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        console.log(`Trying model: ${models[i]} (attempt ${attempt + 1}/${retries + 1})`);
        const model = genAI.getGenerativeModel({ model: models[i] });
        return await model.generateContent(prompt);
      } catch (err) {
        console.error(`Attempt ${attempt + 1} failed for model ${models[i]}:`, err.message);

        // Check for rate limit errors (429) or service unavailable (503) or server errors (500)
        const isRetryable = err.message.includes("503") || 
                           err.message.includes("429") || 
                           err.message.includes("500") ||
                           err.message.includes("rate limit") ||
                           err.message.includes("unavailable");

        if (isRetryable && attempt < retries) {
          console.log(`Model ${models[i]} busy/rate limited. Retrying in ${delay}ms...`);
          await new Promise(res => setTimeout(res, delay));
          delay *= 2; // Exponential backoff
        } else if (i === models.length - 1) {
          throw err; // If all models fail, throw the error
        } else {
          break; // Try the next model
        }
      }
    }
  }
}

// Generate fallback ideas when API is completely unavailable
function generateFallbackIdeas(skills, domain, difficulty, duration) {
  const ideas = `Here are 3 ${difficulty} project ideas for ${domain} using ${skills} (${duration}):

**1. Smart Portfolio Website Generator**
- Build a dynamic portfolio site that auto-generates project showcases from GitHub repos
- Features: AI-powered content summarization, responsive design, dark/light mode
- Technologies: ${skills.split(',')[0].trim()}, React/Vue, Node.js
- Learn: API integration, async programming, UI/UX design

**2. Real-time Collaboration Dashboard**
- Create a team productivity dashboard with live updates and task management
- Features: WebSocket real-time sync, drag-and-drop tasks, progress analytics
- Technologies: ${skills.split(',')[0].trim()}, Socket.io, Express, MongoDB
- Learn: Real-time data handling, state management, database design

**3. AI-Powered Code Review Assistant**
- Develop a tool that analyzes code quality and suggests improvements using pattern matching
- Features: Syntax highlighting, error detection, performance suggestions, Git integration
- Technologies: ${skills.split(',')[0].trim()}, Python/Node.js, GitHub API
- Learn: Static analysis, API design, automation workflows

Note: These are template suggestions. For more personalized ideas, please try again when the AI service is less busy.`;

  return ideas;
}

app.post("/generate", async (req, res) => {
  try {
    const { skills, domain, difficulty, duration } = req.body;

    // Validate input
    if (!skills || !domain || !difficulty || !duration) {
      return res.status(400).json({ 
        error: "Missing required fields. Please provide skills, domain, difficulty, and duration." 
      });
    }

    // Enhanced prompt to ensure at least 3 detailed ideas
    const prompt = `You are an AI project idea generator. Based on the following criteria, generate AT LEAST 3 detailed project ideas:

User Skills: ${skills}
Domain: ${domain}
Difficulty Level: ${difficulty}
Duration: ${duration}

For each project idea, provide:
1. Project Title
2. Brief Description (2-3 sentences)
3. Key Features (3-4 bullet points)
4. Technologies to Use
5. Learning Outcomes

Make sure each idea is unique, practical, and matches the user's skill level and time constraints. Format the response clearly with numbered ideas and clear sections.`;

    let generatedText;
    let usedFallback = false;

    try {
      // Use queue to avoid rate limits
      const result = await queueRequest(prompt);
      generatedText = result.response.text();
    } catch (apiErr) {
      console.error("All API attempts failed:", apiErr.message);
      console.log("Using fallback ideas...");
      generatedText = generateFallbackIdeas(skills, domain, difficulty, duration);
      usedFallback = true;
    }

    // Save to database (optional - if db is connected)
    const query = `INSERT INTO projects (skills, domain, difficulty, duration, generated_idea, created_at) VALUES (?, ?, ?, ?, ?, NOW())`;
    db.query(query, [skills, domain, difficulty, duration, generatedText], (err, result) => {
      if (err) {
        console.error("Database insert error:", err.message);
        console.error("Error code:", err.code);
      } else {
        console.log("✅ Saved to database, ID:", result.insertId);
      }
    });

    res.json({ 
      success: true, 
      idea: generatedText,
      fallback: usedFallback 
    });

  } catch (err) {
    console.error("Final Error:", err.message);
    res.status(503).json({ 
      error: "Service temporarily unavailable. Please try again in a moment.",
      details: err.message 
    });
  }
});

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({ 
    status: "OK", 
    timestamp: new Date().toISOString(),
    queueLength: requestQueue.length 
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
  console.log(`📁 API endpoint: http://localhost:${PORT}/generate`);
  console.log(`💻 Frontend: http://localhost:${PORT}/index.html`);
  console.log(`⏱️ Rate limiter: ${MIN_REQUEST_INTERVAL}ms between requests`);
});