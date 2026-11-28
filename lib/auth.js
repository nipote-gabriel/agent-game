// Site password. Set SITE_PASSWORD in Vercel (Settings → Environment Variables) to
// override the built-in one. Note: this repo is public, so the built-in password
// below can be worked out by anyone who reads the code — use SITE_PASSWORD if that matters.
const crypto = require("crypto");

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest();
const BUILT_IN_HASH = Buffer.from("faa69b10d8d1a8c427e71839a0141e4e83a99c443b5c16e7f7e1cdaca96054de", "hex"); // sha256("fatty")

function expectedHash() {
  const env = process.env.SITE_PASSWORD;
  return env ? sha256(env.trim().toLowerCase()) : BUILT_IN_HASH;
}

function checkPassword(pw) {
  if (typeof pw !== "string" || !pw) return false;
  return crypto.timingSafeEqual(sha256(pw.trim().toLowerCase()), expectedHash());
}

// Read the password a request sent (header), or answer 401 and return false.
function requirePassword(req, res) {
  const pw = req.headers["x-site-password"];
  if (checkPassword(Array.isArray(pw) ? pw[0] : pw)) return true;
  res.status(401).json({ error: "Wrong password.", auth: true });
  return false;
}

module.exports = { checkPassword, requirePassword };
