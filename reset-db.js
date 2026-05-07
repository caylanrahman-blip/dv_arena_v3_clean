const fs = require("fs");

["database.sqlite", "sessions.sqlite"].forEach(file => {
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    console.log(`${file} supprimé`);
  }
});

console.log("Base supprimée. Lance maintenant : npm run init-db");
