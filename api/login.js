// POST /api/login { password } -> { ok }. The client then sends the password
// with every request in the x-site-password header.
const { checkPassword } = require("../lib/auth");

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const body = (typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body) || {};
  // Slow down guessing a little.
  await new Promise((r) => setTimeout(r, 300));
  res.status(200).json({ ok: checkPassword(body.password) });
};
