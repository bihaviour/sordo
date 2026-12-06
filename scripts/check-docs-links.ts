#!/usr/bin/env bun
import { stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

const roots = ["docs", "agent_specs"];
const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

const broken: string[] = [];
let scanned = 0;

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch {
		return false;
	}
}

for (const root of roots) {
	if (!(await exists(root))) continue;
	for (const pattern of ["**/*.md", "**/*.mdx"]) {
		const glob = new Bun.Glob(pattern);
		for await (const rel of glob.scan({ cwd: root, onlyFiles: true })) {
			const filePath = `${root}/${rel}`;
			// Example syntax in code (`![](photo.jpg)`) is not a link.
			const contents = (await Bun.file(filePath).text())
				.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "")
				.replace(/`[^`\n]*`/g, "");
			scanned++;

			for (const match of contents.matchAll(linkRe)) {
				const target = match[1];
				if (!target) continue;
				if (
					target.startsWith("http://") ||
					target.startsWith("https://") ||
					target.startsWith("mailto:") ||
					target.startsWith("#") ||
					target.startsWith("data:")
				) {
					continue;
				}
				const [path] = target.split("#");
				if (!path) continue;
				const absRef = isAbsolute(path)
					? resolve(process.cwd(), path.slice(1))
					: resolve(dirname(filePath), path);
				if (await exists(absRef)) continue;
				broken.push(`${filePath}: -> ${target}`);
			}
		}
	}
}

console.log(`Scanned ${scanned} markdown files.`);
if (broken.length > 0) {
	console.error(`Broken links (${broken.length}):`);
	for (const b of broken) console.error(`  ${b}`);
	process.exit(1);
}
console.log("All relative links resolve.");
