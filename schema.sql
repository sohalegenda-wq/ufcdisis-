PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  role TEXT NOT NULL DEFAULT 'player' CHECK(role IN ('player','simulator','owner')),
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
  fighter_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  banned INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fighters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  division TEXT NOT NULL,
  image_url TEXT,
  rating INTEGER NOT NULL DEFAULT 1000,
  cost INTEGER NOT NULL DEFAULT 0,
  strength INTEGER NOT NULL DEFAULT 50,
  stamina INTEGER NOT NULL DEFAULT 50,
  speed INTEGER NOT NULL DEFAULT 50,
  wrestling INTEGER NOT NULL DEFAULT 50,
  grappling INTEGER NOT NULL DEFAULT 50,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available',
  is_legend INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  starts_at TEXT,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  channel_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bouts (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  red_fighter_id TEXT NOT NULL REFERENCES fighters(id),
  blue_fighter_id TEXT NOT NULL REFERENCES fighters(id),
  red_user_id TEXT REFERENCES users(telegram_id),
  blue_user_id TEXT REFERENCES users(telegram_id),
  red_simulator_id TEXT REFERENCES users(telegram_id),
  blue_simulator_id TEXT REFERENCES users(telegram_id),
  status TEXT NOT NULL DEFAULT 'scheduled',
  winner_fighter_id TEXT,
  method TEXT,
  round_no INTEGER,
  time_text TEXT,
  result_note TEXT,
  seed INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  bout_id TEXT NOT NULL REFERENCES bouts(id) ON DELETE CASCADE,
  telegram_id TEXT NOT NULL REFERENCES users(telegram_id),
  kind TEXT NOT NULL CHECK(kind IN ('strategy','cut_plan')),
  style TEXT,
  original_text TEXT NOT NULL,
  delivered_text TEXT NOT NULL,
  truncated INTEGER NOT NULL DEFAULT 0,
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(bout_id, telegram_id, kind)
);

CREATE TABLE IF NOT EXISTS training (
  telegram_id TEXT PRIMARY KEY REFERENCES users(telegram_id) ON DELETE CASCADE,
  progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS legends (
  fighter_id TEXT PRIMARY KEY REFERENCES fighters(id),
  price INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  passive_bonus INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS collections (
  telegram_id TEXT NOT NULL REFERENCES users(telegram_id),
  fighter_id TEXT NOT NULL REFERENCES fighters(id),
  purchased_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(telegram_id, fighter_id)
);

CREATE TABLE IF NOT EXISTS game_claims (
  id TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL REFERENCES users(telegram_id),
  game TEXT NOT NULL,
  reward INTEGER NOT NULL,
  claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admin_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bouts_tournament ON bouts(tournament_id);
CREATE INDEX IF NOT EXISTS idx_submissions_bout ON submissions(bout_id);
CREATE INDEX IF NOT EXISTS idx_game_claims_user ON game_claims(telegram_id, game, claimed_at);

INSERT OR IGNORE INTO settings(key,value) VALUES
 ('training_rate','1'),
 ('training_bonus_max','15'),
 ('daily_reward','50'),
 ('reaction_reward_max','25'),
 ('strategy_limit','2000'),
 ('cut_plan_limit','16384');
