import { mkdir, copyFile } from "node:fs/promises";
await mkdir("dist/assets", { recursive: true });
for (const name of ["index.html", "chat.css", "about.html"]) await copyFile(`public/${name}`, `dist/assets/${name}`);
await copyFile("dist/web/chat.js", "dist/assets/chat.js");
