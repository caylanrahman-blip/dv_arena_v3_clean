const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcrypt");

const app = express();
const db = new sqlite3.Database("./database.sqlite");

app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));
app.use(express.static("public"));

app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite" }),
  secret: process.env.SESSION_SECRET || "DV_GROUP_ARENA_DEV_SECRET_CHANGE_ME",
  resave: false,
  saveUninitialized: false
}));

function requireLogin(req, res, next) {
  if (!req.session.user) return res.redirect("/login");
  next();
}

function requireHost(req, res, next) {
  if (!req.session.user || req.session.user.role !== "host") return res.status(403).send("Accès refusé : réservé à l’hôte.");
  next();
}

function refreshUserSession(req, callback) {
  if (!req.session.user) return callback();
  db.get("SELECT id, username, role, coins, total_wins, total_losses, avatar_letter, blocked, pledge_text FROM users WHERE id = ?", [req.session.user.id], (err, user) => {
    if (user) req.session.user = user;
    callback();
  });
}

app.use((req, res, next) => {
  res.locals.user = req.session.user;
  res.locals.appName = "DV ARENA";
  next();
});

function getDashboardData(callback) {
  db.all(`
    SELECT polls.*, users.username AS host_name
    FROM polls
    JOIN users ON users.id = polls.host_id
    ORDER BY polls.created_at DESC
  `, [], (err, polls) => {
    db.all("SELECT id, username, role, coins, total_wins, total_losses, avatar_letter, blocked FROM users ORDER BY coins DESC, total_wins DESC LIMIT 10", [], (err, leaderboard) => {
      db.get("SELECT COUNT(*) AS count FROM polls", [], (err, pollCount) => {
        db.get("SELECT COUNT(*) AS count FROM users", [], (err, userCount) => {
          db.get("SELECT COALESCE(SUM(stake),0) AS total FROM bets", [], (err, totalStake) => {
            db.all("SELECT * FROM notifications ORDER BY created_at DESC LIMIT 6", [], (err, notifications) => {
              db.get("SELECT * FROM seasons WHERE active = 1 ORDER BY id DESC LIMIT 1", [], (err, season) => {
                callback({
                  polls: polls || [],
                  leaderboard: leaderboard || [],
                  stats: {
                    pollCount: pollCount?.count || 0,
                    userCount: userCount?.count || 0,
                    totalStake: totalStake?.total || 0
                  },
                  notifications: notifications || [],
                  season
                });
              });
            });
          });
        });
      });
    });
  });
}

app.get("/", requireLogin, (req, res) => {
  refreshUserSession(req, () => {
    getDashboardData((data) => res.render("index", data));
  });
});

app.get("/register", (req, res) => res.render("register", { error: null }));

app.post("/register", async (req, res) => {
  const username = String(req.body.username || "").trim().toUpperCase();
  const password = String(req.body.password || "");

  if (username.length < 3 || password.length < 6) {
    return res.render("register", { error: "Pseudo min. 3 caractères, mot de passe min. 6 caractères." });
  }

  const hash = await bcrypt.hash(password, 10);
  const avatar = username.charAt(0).toUpperCase();

  db.run("INSERT INTO users(username, password_hash, role, coins, avatar_letter) VALUES(?, ?, 'player', 100, ?)",
    [username, hash, avatar],
    function(err) {
      if (err) return res.render("register", { error: "Pseudo déjà utilisé." });
      db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", [`Nouveau technicien inscrit : ${username}`, "info"]);
      res.redirect("/login");
    }
  );
});

app.get("/login", (req, res) => res.render("login", { error: null }));

app.post("/login", (req, res) => {
  const username = String(req.body.username || "").trim().toUpperCase();
  const password = String(req.body.password || "");

  db.get("SELECT * FROM users WHERE username = ?", [username], async (err, user) => {
    if (!user) return res.render("login", { error: "Identifiants incorrects." });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.render("login", { error: "Identifiants incorrects." });

    req.session.user = {
      id: user.id,
      username: user.username,
      role: user.role,
      coins: user.coins,
      total_wins: user.total_wins,
      total_losses: user.total_losses,
      avatar_letter: user.avatar_letter,
      blocked: user.blocked,
      pledge_text: user.pledge_text
    };
    res.redirect("/");
  });
});

app.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/login"));
});

app.get("/polls/new", requireLogin, requireHost, (req, res) => {
  res.render("new-poll", { error: null });
});

app.post("/polls/new", requireLogin, requireHost, (req, res) => {
  const title = String(req.body.title || "").trim();
  const description = String(req.body.description || "").trim();
  const stake = Number(req.body.stake);
  const category = String(req.body.category || "diagnostic").trim();
  const options = [
    String(req.body.option1 || "").trim(),
    String(req.body.option2 || "").trim(),
    String(req.body.option3 || "").trim(),
    String(req.body.option4 || "").trim()
  ].filter(Boolean);

  if (!title || ![5,10,15,20].includes(stake) || options.length < 2) {
    return res.render("new-poll", { error: "Titre obligatoire, mise 5/10/15/20, minimum 2 choix." });
  }

  db.get("SELECT id FROM seasons WHERE active = 1 ORDER BY id DESC LIMIT 1", [], (err, season) => {
    db.run("INSERT INTO polls(title, description, stake, category, host_id, season_id) VALUES(?, ?, ?, ?, ?, ?)",
      [title, description, stake, category, req.session.user.id, season?.id || null],
      function(err) {
        const pollId = this.lastID;
        const stmt = db.prepare("INSERT INTO options(poll_id, label) VALUES(?, ?)");
        options.forEach(opt => stmt.run(pollId, opt));
        stmt.finalize(() => {
          db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", [`Nouveau sondage technique créé : ${title}`, "success"]);
          res.redirect(`/polls/${pollId}`);
        });
      }
    );
  });
});

app.get("/polls/:id", requireLogin, (req, res) => {
  refreshUserSession(req, () => {
    const pollId = req.params.id;

    db.get(`
      SELECT polls.*, users.username AS host_name
      FROM polls
      JOIN users ON users.id = polls.host_id
      WHERE polls.id = ?
    `, [pollId], (err, poll) => {
      if (!poll) return res.status(404).send("Sondage introuvable.");

      db.all("SELECT * FROM options WHERE poll_id = ?", [pollId], (err, options) => {
        db.get("SELECT * FROM bets WHERE poll_id = ? AND user_id = ?", [pollId, req.session.user.id], (err, bet) => {
          db.all(`
            SELECT bets.*, users.username, users.avatar_letter, options.label AS option_label
            FROM bets
            JOIN users ON users.id = bets.user_id
            JOIN options ON options.id = bets.option_id
            WHERE bets.poll_id = ?
            ORDER BY bets.created_at ASC
          `, [pollId], (err, bets) => {
            res.render("poll", { poll, options, bet, bets, error: null });
          });
        });
      });
    });
  });
});

app.post("/polls/:id/bet", requireLogin, (req, res) => {
  refreshUserSession(req, () => {
    const pollId = Number(req.params.id);
    const optionId = Number(req.body.option_id);

    if (req.session.user.blocked) return res.status(403).send("Compte bloqué : gage non validé.");

    db.get("SELECT * FROM polls WHERE id = ?", [pollId], (err, poll) => {
      if (!poll || poll.status !== "open") return res.status(400).send("Sondage fermé ou introuvable.");

      if (req.session.user.coins < poll.stake) {
        return res.status(400).send("Pas assez de pièces pour participer.");
      }

      db.get("SELECT id FROM bets WHERE poll_id = ? AND user_id = ?", [pollId, req.session.user.id], (err, existing) => {
        if (existing) return res.status(400).send("Tu as déjà participé.");

        db.run("UPDATE users SET coins = coins - ? WHERE id = ?", [poll.stake, req.session.user.id], () => {
          db.run("INSERT INTO bets(poll_id, user_id, option_id, stake) VALUES(?, ?, ?, ?)",
            [pollId, req.session.user.id, optionId, poll.stake],
            () => {
              db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", [`${req.session.user.username} a engagé ${poll.stake} pièces sur un sondage.`, "info"]);
              res.redirect(`/polls/${pollId}`);
            }
          );
        });
      });
    });
  });
});

app.post("/polls/:id/close", requireLogin, requireHost, (req, res) => {
  const pollId = Number(req.params.id);
  const winningOptionId = Number(req.body.winning_option_id);

  db.get("SELECT * FROM polls WHERE id = ?", [pollId], (err, poll) => {
    if (!poll || poll.status !== "open") return res.status(400).send("Sondage déjà fermé ou introuvable.");

    db.all("SELECT * FROM bets WHERE poll_id = ?", [pollId], (err, bets) => {
      const winners = bets.filter(b => b.option_id === winningOptionId);
      const pot = bets.reduce((sum, b) => sum + b.stake, 0);

      db.serialize(() => {
        db.run("BEGIN TRANSACTION");
        db.run("UPDATE polls SET status = 'closed', winning_option_id = ?, closed_at = CURRENT_TIMESTAMP WHERE id = ?", [winningOptionId, pollId]);

        bets.forEach(b => {
          const won = b.option_id === winningOptionId;
          db.run("UPDATE bets SET result = ? WHERE id = ?", [won ? "win" : "lose", b.id]);
          db.run(`UPDATE users SET ${won ? "total_wins = total_wins + 1" : "total_losses = total_losses + 1"} WHERE id = ?`, [b.user_id]);
        });

        if (winners.length > 0) {
          const gainPerWinner = Math.floor(pot / winners.length);
          winners.forEach(w => {
            db.run("UPDATE users SET coins = coins + ? WHERE id = ?", [gainPerWinner, w.user_id]);
          });
        }

        db.run(`
          UPDATE users
          SET blocked = 1,
              pledge_text = COALESCE(pledge_text, 'Gage à définir par RACAY')
          WHERE coins <= 0
        `);

        db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", [`Sondage clôturé : ${pot} pièces redistribuées.`, "success"]);
        db.run("COMMIT", () => res.redirect(`/polls/${pollId}`));
      });
    });
  });
});

app.get("/admin/users", requireLogin, requireHost, (req, res) => {
  db.all("SELECT id, username, role, coins, total_wins, total_losses, avatar_letter, blocked, pledge_text, created_at FROM users ORDER BY coins DESC", [], (err, users) => {
    res.render("admin-users", { users });
  });
});

app.post("/admin/users/:id/pledge", requireLogin, requireHost, (req, res) => {
  const userId = Number(req.params.id);
  const pledge = String(req.body.pledge_text || "").trim();

  db.run("UPDATE users SET pledge_text = ?, blocked = 1 WHERE id = ?", [pledge || "Gage à définir par RACAY", userId], () => {
    db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", ["Un gage a été défini.", "warning"]);
    res.redirect("/admin/users");
  });
});

app.post("/admin/users/:id/reinstate", requireLogin, requireHost, (req, res) => {
  const userId = Number(req.params.id);

  db.run("UPDATE users SET blocked = 0, pledge_text = NULL, coins = CASE WHEN coins <= 0 THEN 100 ELSE coins END WHERE id = ?", [userId], () => {
    db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", ["Un joueur a été réintégré après validation du gage.", "success"]);
    res.redirect("/admin/users");
  });
});

app.post("/admin/season/reset", requireLogin, requireHost, (req, res) => {
  db.serialize(() => {
    db.run("BEGIN TRANSACTION");
    db.run("UPDATE seasons SET active = 0, closed_at = CURRENT_TIMESTAMP WHERE active = 1");
    db.run("INSERT INTO seasons(name, active) VALUES('Nouvelle saison - Atelier électronique DV GROUP', 1)");
    db.run("UPDATE users SET coins = 100, total_wins = 0, total_losses = 0, blocked = 0, pledge_text = NULL WHERE role = 'player'");
    db.run("INSERT INTO notifications(message, type) VALUES(?, ?)", ["Nouvelle saison : joueurs remis à 100 pièces.", "success"]);
    db.run("COMMIT", () => res.redirect("/"));
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Serveur lancé : http://localhost:${PORT}`);
});
