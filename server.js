const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

// ==== Storage abstraction ====
// Detects environment: Vercel KV (cloud) vs File-based (local)

let storage;

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

if (REDIS_URL) {
  // ---- Upstash Redis storage (Vercel cloud) ----
  const { Redis } = require('@upstash/redis');
  const redis = new Redis({
    url: REDIS_URL,
    token: REDIS_TOKEN
  });

  storage = {
    async get(key, fallback) {
      const val = await redis.get(key);
      return val ?? fallback;
    },
    async set(key, data) {
      await redis.set(key, JSON.stringify(data));
    }
  };

  console.log('[Storage] Upstash Redis');
} else {
  // ---- File-based storage (local) ----
  const fs = require('fs');
  const DATA_DIR = path.join(__dirname, 'data');
  const BACKUP_DIR = path.join(__dirname, 'backup');

  [DATA_DIR, BACKUP_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  });

  const FILES = {
    entries: path.join(DATA_DIR, 'entries.json'),
    employees: path.join(DATA_DIR, 'employees.json'),
    senders: path.join(DATA_DIR, 'senders.json'),
    meta: path.join(DATA_DIR, 'meta.json')
  };

  const DEFAULTS = { entries: [], employees: [], senders: [], meta: { lastAutoBackup: null } };

  Object.entries(FILES).forEach(([key, fp]) => {
    if (!fs.existsSync(fp)) {
      fs.writeFileSync(fp, JSON.stringify(DEFAULTS[key], null, 2), 'utf8');
    }
  });

  function writeAtomic(fp, data) {
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, fp);
  }

  function readJSON(fp, fallback) {
    try { return JSON.parse(fs.readFileSync(fp, 'utf8')); }
    catch { return fallback; }
  }

  storage = {
    async get(key, fallback) {
      return readJSON(FILES[key], fallback);
    },
    async set(key, data) {
      writeAtomic(FILES[key], data);
    },
    // Local-only: save backup to file
    saveBackupFile(fileName, data) {
      fs.writeFileSync(path.join(BACKUP_DIR, fileName), JSON.stringify(data, null, 2), 'utf8');
    }
  };

  console.log('[Storage] File-based (local)');
}

// ==== API Routes ====

// ---- Entries ----
app.get('/api/entries', async (req, res) => {
  res.json(await storage.get('entries', []));
});

app.post('/api/entries', async (req, res) => {
  await storage.set('entries', req.body);
  res.json({ ok: true });
});

// ---- Employees ----
app.get('/api/employees', async (req, res) => {
  res.json(await storage.get('employees', []));
});

app.post('/api/employees', async (req, res) => {
  await storage.set('employees', req.body);
  res.json({ ok: true });
});

// ---- Senders ----
app.get('/api/senders', async (req, res) => {
  res.json(await storage.get('senders', []));
});

app.post('/api/senders', async (req, res) => {
  await storage.set('senders', req.body);
  res.json({ ok: true });
});

// ---- Auto-backup date ----
app.get('/api/auto-backup-date', async (req, res) => {
  const meta = await storage.get('meta', { lastAutoBackup: null });
  res.json({ date: meta.lastAutoBackup || null });
});

app.post('/api/auto-backup-date', async (req, res) => {
  const meta = await storage.get('meta', { lastAutoBackup: null });
  meta.lastAutoBackup = req.body.date || null;
  await storage.set('meta', meta);
  res.json({ ok: true });
});

// ---- Server-side auto backup ----
app.post('/api/backup/auto', async (req, res) => {
  try {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, '-');
    const fileName = `auto_backup_${dateStr}_${timeStr}.json`;

    const backup = {
      exportedAt: now.toISOString(),
      autoBackup: true,
      period: 'sve',
      entries: req.body.entries || [],
      employees: req.body.employees || [],
      senders: req.body.senders || []
    };

    // Save backup file (local) or KV entry (Vercel)
    if (storage.saveBackupFile) {
      storage.saveBackupFile(fileName, backup);
    } else {
      // On Vercel: store latest backup in KV
      await storage.set('latest_backup', backup);
    }

    // Update meta
    const meta = await storage.get('meta', { lastAutoBackup: null });
    meta.lastAutoBackup = now.toISOString();
    await storage.set('meta', meta);

    console.log(`[Auto Backup] ${fileName} (${backup.entries.length} unosa)`);
    res.json({ ok: true, date: now.toISOString(), file: fileName });
  } catch (err) {
    console.error('[Auto Backup] Error:', err);
    res.status(500).json({ error: 'Backup failed' });
  }
});

// Export for Vercel serverless
module.exports = app;

// ---- Start (local only) ----
if (!process.env.VERCEL) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log('');
    console.log('========================================');
    console.log('  Evidencija raspodele poslova');
    console.log('========================================');
    console.log(`  Server pokrenut na portu ${PORT}`);
    console.log(`  Lokalno:  http://localhost:${PORT}`);
    console.log('');

    const nets = require('os').networkInterfaces();
    for (const iface of Object.values(nets)) {
      for (const cfg of iface) {
        if (cfg.family === 'IPv4' && !cfg.internal) {
          console.log(`  Mreza:    http://${cfg.address}:${PORT}`);
        }
      }
    }

    console.log('');
    console.log('  Podaci:   ./data/');
    console.log('  Backup:   ./backup/');
    console.log('========================================');
    console.log('');
  });
}
