const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcrypt");

const db = new sqlite3.Database("./database.sqlite");

db.serialize(async () => {
  db.run("PRAGMA foreign_keys = ON");

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'player',
      coins INTEGER NOT NULL DEFAULT 100,
      total_wins INTEGER NOT NULL DEFAULT 0,
      total_losses INTEGER NOT NULL DEFAULT 0,
      avatar_letter TEXT NOT NULL DEFAULT 'U',
      blocked INTEGER NOT NULL DEFAULT 0,
      pledge_text TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS seasons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      closed_at DATETIME
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      stake INTEGER NOT NULL CHECK(stake IN (5, 10, 15, 20)),
      status TEXT NOT NULL DEFAULT 'open',
      category TEXT NOT NULL DEFAULT 'diagnostic',
      host_id INTEGER NOT NULL,
      season_id INTEGER,
      winning_option_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      closed_at DATETIME,
      FOREIGN KEY(host_id) REFERENCES users(id),
      FOREIGN KEY(season_id) REFERENCES seasons(id),
      FOREIGN KEY(winning_option_id) REFERENCES options(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      FOREIGN KEY(poll_id) REFERENCES polls(id) ON DELETE CASCADE
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS bets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      option_id INTEGER NOT NULL,
      stake INTEGER NOT NULL,
      result TEXT DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(poll_id, user_id),
      FOREIGN KEY(poll_id) REFERENCES polls(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id),
      FOREIGN KEY(option_id) REFERENCES options(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      read INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id)
    )
  `);

  db.get("SELECT id FROM seasons WHERE active = 1", [], (err, season) => {
    if (!season) {
      db.run("INSERT INTO seasons(name, active) VALUES('Saison 1 - Atelier électronique DV GROUP', 1)");
    }
  });

  const hostPassword = await bcrypt.hash("racay123", 10);

  db.get("SELECT id FROM users WHERE username = ?", ["RACAY"], (err, row) => {
    if (!row) {
      db.run(
        "INSERT INTO users(username, password_hash, role, coins, avatar_letter) VALUES(?, ?, ?, ?, ?)",
        ["RACAY", hostPassword, "host", 100, "R"],
        () => {
          db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", ["DV ARENA initialisée : thème électronique de puissance activé.", "success"]);
          db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", ["RACAY est défini comme hôte de la partie.", "info"]);
          console.log("Compte hôte créé : RACAY / racay123");
          console.log("Aucun compte joueur test créé. Les collègues doivent créer leur compte.");
          db.close();
        }
      );
    } else {
      console.log("Base déjà initialisée.");
      db.close();
    }
  });
});
