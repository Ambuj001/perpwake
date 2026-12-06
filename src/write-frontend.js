import { cp, copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderPage } from "./render-reader.js";

const assets = fileURLToPath(new URL("../reader/", import.meta.url));

export async function writeFrontend(output, recordings) {
  recordings.sort(
    (a, b) =>
      b.audit.firstMs - a.audit.firstMs ||
      a.audit.reportSha256.localeCompare(b.audit.reportSha256),
  );
  for (const page of [
    "index.html",
    "dashboard.html",
    "terminal.html",
    "agent.html",
    "sessions.html",
    "connect.html",
    "app.html",
  ]) {
    const template = await readFile(join(assets, page), "utf8");
    await writeFile(join(output, page), renderPage(template, page, recordings));
  }
  await cp(join(assets, "assets"), join(output, "assets"), { recursive: true });
  await copyFile(join(assets, "reader.css"), join(output, "reader.css"));
  await build({
    entryPoints: ["dashboard.js", "terminal.js", "reader.js"].map((name) =>
      join(assets, name),
    ),
    outdir: output,
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "esm",
    splitting: true,
    chunkNames: "assets/modules/[name]-[hash]",
    minify: true,
    legalComments: "eof",
    define: {
      "process.env.WALLETCONNECT_PROJECT_ID": JSON.stringify(process.env.WALLETCONNECT_PROJECT_ID || "a943047f37c2135631ff0183edb3bea3"),
      "process.env.SEPOLIA_RPC_URL": "undefined",
      "process.env.PRIVY_APP_ID": JSON.stringify(process.env.PRIVY_APP_ID || "cmxac9hdr02h70gjs6cl4wcjh"),
      "process.env.NODE_ENV": '"production"',
    },
  });
}
