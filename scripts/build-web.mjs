import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
await mkdir("dist/web", { recursive: true });
await build({
  entryPoints: ["web/app.jsx"],
  outdir: "dist/web",
  bundle: true,
  minify: true,
  jsx: "automatic",
  target: "es2022",
  loader: { ".woff2": "file" },
  define: { "process.env.NODE_ENV": '"production"' },
});
await copyFile("web/index.html", "dist/web/index.html");
