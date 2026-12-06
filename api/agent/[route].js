// One serverless function for every /api/agent/* route (the Hobby plan allows 12 functions).
import report from "../../src/routes/agent-report.js";
import ens from "../../src/routes/agent-ens.js";
import cycle from "../../src/routes/agent-cycle.js";

const routes = { report, ens, cycle };

export default function handler(req, res) {
  const route = routes[req.query?.route];
  if (!route) return res.status(404).json({ error: "Unknown agent route." });
  return route(req, res);
}
