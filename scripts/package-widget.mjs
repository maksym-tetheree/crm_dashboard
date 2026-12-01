import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const version = pkg.version;

const html = await readFile(path.join(dist, "index.html"), "utf8");
const widgetHtml = html.replaceAll('src="./', 'src="./').replaceAll('href="./', 'href="./');
if (!widgetHtml.includes(`widget-${version}.js`) || !widgetHtml.includes(`styles-${version}.css`)) {
  throw new Error(`Built HTML is missing versioned assets for ${version}`);
}

const zip = new JSZip();
zip.file("plugin-manifest.json", await readFile(path.join(root, "plugin-manifest.json")));
zip.file("app/widget.html", widgetHtml);

async function addFile(zipPath, diskPath) {
  zip.file(zipPath, await readFile(diskPath));
}

await addFile("app/favicon.svg", path.join(root, "public", "favicon.svg"));
if (widgetHtml.includes("zoho-frame.js")) {
  await addFile("app/zoho-frame.js", path.join(dist, "zoho-frame.js"));
}
await addFile(`app/assets/widget-${version}.js`, path.join(dist, "assets", `widget-${version}.js`));
await addFile(`app/assets/styles-${version}.css`, path.join(dist, "assets", `styles-${version}.css`));

const releaseDir = path.join(root, "release");
await mkdir(releaseDir, { recursive: true });
const zipPath = path.join(releaseDir, `CRM-Dashboard-${version}.zip`);
await writeFile(zipPath, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
console.log(zipPath);
