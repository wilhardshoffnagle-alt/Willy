import express from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFile, writeFile } from 'fs/promises';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

// ============================================================
// CityBike shared spend tracker
// Entries are stored in a JSON file on disk so Willy and Aden
// see the same totals from any device that hits this server.
// ============================================================
const CITYBIKE_FILE = join(__dirname, 'citybike-data.json');

async function readEntries() {
  try {
    return JSON.parse(await readFile(CITYBIKE_FILE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return []; // no file yet
    throw err;
  }
}

async function writeEntries(entries) {
  await writeFile(CITYBIKE_FILE, JSON.stringify(entries, null, 2));
}

app.get('/api/citybike', async (req, res) => {
  try {
    res.json(await readEntries());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/citybike', async (req, res) => {
  const { person, amount, note } = req.body;
  const value = Number(amount);

  if (person !== 'Willy' && person !== 'Aden') {
    return res.status(400).json({ error: 'person must be "Willy" or "Aden"' });
  }
  if (!Number.isFinite(value) || value < 0) {
    return res.status(400).json({ error: 'amount must be a non-negative number' });
  }

  try {
    const entries = await readEntries();
    const entry = {
      id: Date.now(),
      person,
      amount: value,
      note: typeof note === 'string' ? note.slice(0, 200) : '',
    };
    entries.push(entry);
    await writeEntries(entries);
    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/citybike/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const entries = await readEntries();
    const remaining = entries.filter((e) => e.id !== id);
    await writeEntries(remaining);
    res.json({ deleted: entries.length - remaining.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const apiKey = process.env.ANTHROPIC_API_KEY;
const client = apiKey ? new Anthropic({ apiKey }) : null;

// ============================================================
// CUSTOMIZE YOUR QUEST CATEGORIES HERE
// Add, remove, or edit these to shape what the AI recommends.
// The AI uses these as a menu of inspiration, then tailors
// specific suggestions to the user's location and situation.
// ============================================================
const QUEST_CATEGORIES = [
  'Getting food or trying a new restaurant',
  'Getting boba, coffee, or drinks at a cafe',
  'Going to a park, trail, or outdoor green space',
  'Watching a movie at a theater',
  'Bowling, mini golf, or arcade games',
  'Exploring a new neighborhood or area you\'ve never visited',
  'Going thrift shopping or browsing a unique local store',
  'Late night snack run or dessert spot',
  'Live music, open mic, or entertainment venue',
  'Escape room or board game cafe',
  'Going to a sports bar to watch a game',
  'Ice cream, boba, or specialty dessert',
  'Night market, farmers market, or street food',
  'Rooftop bar or scenic viewpoint',
  'Comedy show, trivia night, or karaoke',
  'Going for a drive to somewhere new',
  'Finding a cool local spot or hidden gem',
];

app.post('/api/recommend', async (req, res) => {
  if (!client) {
    return res.status(500).json({
      error: 'Server not configured. Set the ANTHROPIC_API_KEY environment variable and restart.',
    });
  }

  const { timeOfDay, reason, location } = req.body;

  if (!timeOfDay || !reason || !location) {
    return res.status(400).json({ error: 'Missing required fields: timeOfDay, reason, location' });
  }

  // Set up Server-Sent Events for streaming
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  try {
    const systemPrompt = `You are "Quest Master", an enthusiastic guide helping groups of friends discover fun things to do. Suggest exactly 3 "side quests" based on the details provided.

Format EACH quest exactly like this (including the --- separator):

## ⚔️ Quest [N]: [Creative, exciting quest name]
**Type:** [Activity category with a relevant emoji]
**The Mission:** [2-3 sentences describing the activity and why it's perfect for their specific time of day, mood, and location]
**Where to Go:** [Specific guidance on what types of venues or spots to search for in their area. Mention what to look up, what makes a great pick, and any timing tips.]
**Quest Reward:** [1-2 sentences on the experience, vibes, or memories they'll walk away with]

---

Vary the energy level: make one quest chill/low-key, one moderately active, and one more adventurous. Be enthusiastic, specific, and always tailor to the exact time of day, mood, and location given.`;

    const userPrompt = `My friends and I need a side quest!

🕐 Time of day: ${timeOfDay}
💭 Why we want to go out: ${reason}
📍 Our area: ${location}

Activity ideas to draw inspiration from:
• ${QUEST_CATEGORIES.join('\n• ')}

Give us 3 perfect side quests!`;

    const stream = client.messages.stream({
      model: 'claude-opus-4-7',
      max_tokens: 1600,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    stream.on('text', (text) => {
      res.write(`data: ${JSON.stringify({ text })}\n\n`);
    });

    await stream.finalMessage();
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    console.error('Anthropic API error:', error.message);
    res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
    res.end();
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  const keyStatus = process.env.ANTHROPIC_API_KEY ? '✓ Set' : '✗ Missing (set ANTHROPIC_API_KEY)';
  console.log(`\n⚔️  Side Quest Generator`);
  console.log(`   URL:     http://localhost:${PORT}/side-quests.html`);
  console.log(`   API key: ${keyStatus}`);
  console.log(`\n🚲 CityBike Spend Tracker`);
  console.log(`   URL:     http://localhost:${PORT}/citybike.html\n`);
});
