export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const url = process.env.SHADOW_WORKER_URL;
  if (!url)
    return res
      .status(503)
      .json({ error: "Persistent shadow host is not connected." });
  try {
    const r = await fetch(new URL("/command", url), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(7000),
    });
    res.setHeader("Cache-Control", "no-store");
    return res.status(r.status).json(await r.json());
  } catch {
    return res.status(503).json({ error: "Shadow worker unavailable." });
  }
}
