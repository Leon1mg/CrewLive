require('dotenv').config();
const express = require('express');
const session = require('express-session');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const HEVY_AUTH_URL = 'https://hevy.com/oauth/authorize';
const HEVY_TOKEN_URL = 'https://api.hevyapp.com/oauth/token';
const HEVY_API_BASE = 'https://api.hevyapp.com/v1';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'crewlive-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));

const liveSessions = new Map();

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/auth', (req, res) => {
  const params = new URLSearchParams({
    client_id: process.env.HEVY_CLIENT_ID,
    redirect_uri: process.env.REDIRECT_URI,
    response_type: 'code',
    scope: 'workouts:read workouts:write profile:read',
    state: Math.random().toString(36).substring(7)
  });
  res.redirect(`${HEVY_AUTH_URL}?${params.toString()}`);
});

app.get('/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error || !code) return res.redirect('/?error=auth_failed');

  try {
    const tokenRes = await axios.post(HEVY_TOKEN_URL, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: process.env.REDIRECT_URI,
      client_id: process.env.HEVY_CLIENT_ID,
      client_secret: process.env.HEVY_CLIENT_SECRET
    });

    req.session.accessToken = tokenRes.data.access_token;
    req.session.refreshToken = tokenRes.data.refresh_token;

    try {
      const userRes = await axios.get(`${HEVY_API_BASE}/user/info`, {
        headers: { Authorization: `Bearer ${req.session.accessToken}` }
      });
      const user = userRes.data.data || userRes.data;
      req.session.userId = user.id;
      req.session.userName = user.name || user.username || 'Unknown';
      console.log('User loaded:', req.session.userName);
    } catch (e) {
      console.error('User info failed:', e.response?.data || e.message);
      req.session.userId = 'user-' + Math.random().toString(36).slice(2, 8);
      req.session.userName = 'Unknown User';
    }

    res.redirect('/');
  } catch (err) {
    console.error('Token exchange failed:', err.response?.data || err.message);
    res.redirect('/?error=token_failed');
  }
});

app.get('/api/me', (req, res) => {
  if (req.session.accessToken) {
    res.json({ loggedIn: true, name: req.session.userName });
  } else {
    res.status(401).json({ loggedIn: false });
  }
});

app.post('/api/live/start', async (req, res) => {
  if (!req.session.accessToken) return res.status(401).json({ error: 'Not authenticated' });

  const { title = 'CrewLive Session' } = req.body;
  const startTime = new Date().toISOString();
  const userId = req.session.userId || 'unknown';
  const userName = req.session.userName || 'User';

  try {
    const payload = {
      workout: {
        title: `🔴 Live - ${title}`,
        start_time: startTime,
        end_time: startTime,
        is_private: false,
        exercises: [{
          exercise_template_id: "D04AC939",
          notes: "CrewLive",
          sets: [{ type: "normal", weight_kg: 0, reps: 1 }]
        }]
      }
    };

    const workoutRes = await axios.post(`${HEVY_API_BASE}/workouts`, payload, {
      headers: { Authorization: `Bearer ${req.session.accessToken}` }
    });

    liveSessions.set(userId, {
      title,
      startTime,
      progress: 'Training',
      userName,
      workoutId: workoutRes.data.id || workoutRes.data.workout?.id,
      lastUpdate: Date.now()
    });

    res.json({ success: true });
  } catch (err) {
    console.error('Workout create error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Failed to start', details: err.response?.data || err.message });
  }
});

app.post('/api/live/end', (req, res) => {
  const userId = req.session.userId;
  if (userId && liveSessions.has(userId)) {
    liveSessions.delete(userId);
    res.json({ success: true });
  } else {
    res.status(404).json({ error: 'No session' });
  }
});

app.get('/api/live', (req, res) => {
  const sessions = Array.from(liveSessions.entries()).map(([userId, data]) => ({
    userId,
    ...data,
    durationMin: Math.round((Date.now() - new Date(data.startTime).getTime()) / 60000)
  }));
  res.json({ sessions });
});

app.listen(PORT, () => {
  console.log(`CrewLive running on http://localhost:${PORT}`);
});
