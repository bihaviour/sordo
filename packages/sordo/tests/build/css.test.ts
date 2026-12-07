import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { BunPlugin } from "bun";
import {
	buildCss,
	extractDataUrls,
	loadTailwindPlugin,
	missingPackageHint,
	usesTailwind,
} from "../../src/build/css.ts";
import { build } from "../../src/build/index.ts";
import { setupDevClient } from "../../src/dev/client.ts";
import { inlineAssetResponse } from "../../src/server/inline-assets.ts";

const FIXTURES = join(import.meta.dir, "..", "fixtures");
const CSS_APP = join(FIXTURES, "css-app");
const CSS_ENTRY = join(CSS_APP, "styles/app.css");
const created: string[] = [];

afterAll(async () => {
	for (const d of created) await Bun.$`rm -rf ${d}`.quiet();
	for (const f of ["css-app", "build-app"]) {
		await Bun.$`rm -rf ${join(FIXTURES, f, "app", "sordo-gen")}`.quiet();
	}
});

async function makeOut(): Promise<string> {
	const out = (await Bun.$`mktemp -d -t sordo-css.XXXXXX`.text()).trim();
	created.push(out);
	return out;
}

type Worker = {
	default: { fetch: (req: Request) => Promise<Response> };
};

const HASHED_CSS = /^\/_sordo\/client\/app-[a-z0-9]+\.css$/;

describe("build with a css entry", () => {
	test("emits a hashed stylesheet and records it in the manifest", async () => {
		const outDir = await makeOut();
		const res = await build({
			appDir: join(CSS_APP, "app"),
			outDir,
			target: "edge",
			css: CSS_ENTRY,
		});

		const href = res.clientManifest.css ?? "";
		expect(href).toMatch(HASHED_CSS);
		const onDisk = await Bun.file(
			`${outDir}/client/${href.slice("/_sordo/client/".length)}`,
		).text();
		expect(onDisk).toContain(".brand");
		// @import is bundled into the one sheet.
		expect(onDisk).toContain("margin");

		const manifest = await Bun.file(`${outDir}/manifest.json`).json();
		expect(manifest.css).toBe(href);
	});

	test("edge worker links the sheet in HTML and serves it", async () => {
		const outDir = await makeOut();
		const res = await build({
			appDir: join(CSS_APP, "app"),
			outDir,
			target: "edge",
			css: { entry: CSS_ENTRY },
		});
		const href = res.clientManifest.css ?? "";
		const worker = (await import(`${outDir}/worker.js`)) as Worker;

		const html = await (
			await worker.default.fetch(new Request("http://x/"))
		).text();
		expect(html).toContain(`<link rel="stylesheet" href="${href}"/>`);

		const sheet = await worker.default.fetch(new Request(`http://x${href}`));
		expect(sheet.status).toBe(200);
		expect(sheet.headers.get("content-type")).toContain("text/css");
		expect(sheet.headers.get("cache-control")).toContain("immutable");
		expect(await sheet.text()).toContain(".brand");
	});

	test("bun server serves the sheet from the bundle, not the disk", async () => {
		const outDir = await makeOut();
		const port = 43000 + Math.floor(Math.random() * 2000);
		const res = await build({
			appDir: join(CSS_APP, "app"),
			outDir,
			target: "bun",
			port,
			css: CSS_ENTRY,
		});
		const href = res.clientManifest.css ?? "";
		// The sheet must come from the inlined bundle data.
		await Bun.$`rm -rf ${`${outDir}/client`}`.quiet();

		const proc = Bun.spawn({
			cmd: ["bun", res.serverEntry],
			stdout: "pipe",
			stderr: "pipe",
		});
		try {
			const base = `http://localhost:${port}`;
			let home: Response | undefined;
			for (let i = 0; i < 100 && !home; i++) {
				try {
					home = await fetch(`${base}/`);
				} catch {
					await Bun.sleep(100);
				}
			}
			if (!home) {
				throw new Error(
					`server never bound :${port}\n${await new Response(proc.stderr).text()}`,
				);
			}
			expect(await home.text()).toContain(
				`<link rel="stylesheet" href="${href}"/>`,
			);
			const sheet = await fetch(`${base}${href}`);
			expect(sheet.status).toBe(200);
			expect(sheet.headers.get("content-type")).toContain("text/css");
			expect(await sheet.text()).toContain(".brand");
		} finally {
			proc.kill();
			await proc.exited;
		}
	});

	test("missing entry fails the build with the path", async () => {
		const outDir = await makeOut();
		expect(
			build({
				appDir: join(CSS_APP, "app"),
				outDir,
				target: "edge",
				css: join(CSS_APP, "styles/nope.css"),
			}),
		).rejects.toThrow(/css entry not found: .*nope\.css/);
	});
});

describe("build without a css entry", () => {
	test("emits no stylesheet, no manifest key and no <link>", async () => {
		const outDir = await makeOut();
		const res = await build({
			appDir: join(FIXTURES, "build-app/app"),
			outDir,
			target: "edge",
		});
		expect(res.clientManifest.css).toBeUndefined();
		const manifest = await Bun.file(`${outDir}/manifest.json`).json();
		expect("css" in manifest).toBeFalse();
		// inline-assets.json still lists JS chunks (#64); just no stylesheet.
		const inlined = Bun.file(`${outDir}/inline-assets.json`);
		const urls = (await inlined.exists())
			? ((await inlined.json()) as Array<{ url: string }>).map((a) => a.url)
			: [];
		expect(urls.filter((u) => u.endsWith(".css"))).toEqual([]);
		const cssFiles = await Array.fromAsync(
			new Bun.Glob("**/*.css").scan({ cwd: outDir }),
		);
		expect(cssFiles).toEqual([]);

		const worker = (await import(`${outDir}/worker.js`)) as Worker;
		const html = await (
			await worker.default.fetch(new Request("http://x/"))
		).text();
		expect(html).not.toContain('rel="stylesheet"');
	});
});

describe("dev client", () => {
	test("builds the sheet, links it via the manifest and serves it", async () => {
		const outDir = await makeOut();
		const dev = await setupDevClient({
			appDir: join(CSS_APP, "app"),
			outDir,
			hydrate: "off",
			css: CSS_ENTRY,
		});
		const href = dev.manifest.css ?? "";
		expect(href).toMatch(HASHED_CSS);

		const route = Object.values(dev.routes)[0] as unknown as (
			req: Request,
		) => Promise<Response>;
		const res = await route(new Request(`http://x${href}`));
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/css");
		expect(await res.text()).toContain(".brand");
	});
});

describe("tailwind", () => {
	test("detects a tailwind entry", () => {
		expect(usesTailwind('@import "tailwindcss";')).toBeTrue();
		expect(usesTailwind("@import 'tailwindcss' layer(base);")).toBeTrue();
		expect(usesTailwind("@tailwind base;")).toBeTrue();
		expect(usesTailwind('@import "./tokens.css";')).toBeFalse();
	});

	test("missing bun-plugin-tailwind fails with an install hint", async () => {
		expect(
			loadTailwindPlugin("/nowhere", {
				resolve: () => {
					throw new Error("Cannot find package");
				},
			}),
		).rejects.toThrow(/bun add -D bun-plugin-tailwind/);
	});

	test("a module without a plugin export is rejected", async () => {
		expect(
			loadTailwindPlugin("/x", {
				resolve: () => "/x/plugin.js",
				importModule: async () => ({ default: { name: "nope" } }),
			}),
		).rejects.toThrow(/does not export a Bun plugin/);
	});

	test("the loaded plugin runs on a tailwind entry", async () => {
		const outDir = await makeOut();
		const entry = `${outDir}/src/app.css`;
		await Bun.write(entry, '@import "tailwindcss";\n');
		const fake: BunPlugin = {
			name: "fake-tailwind",
			setup(b) {
				b.onLoad({ filter: /app\.css$/ }, () => ({
					contents: ".from-plugin{color:teal}",
					loader: "css",
				}));
			},
		};
		let loadedFrom = "";
		const out = await buildCss({
			css: entry,
			appDir: outDir,
			clientOutDir: `${outDir}/client`,
			publicPrefix: "/_sordo/client/",
			mode: "production",
			loadTailwind: async (from) => {
				loadedFrom = from;
				return fake;
			},
		});
		expect(loadedFrom).toBe(outDir);
		const sheet = out.files.find((f) => f.url === out.href);
		expect(await Bun.file(sheet?.path ?? "").text()).toContain("from-plugin");
	});

	test("tailwind: false skips the plugin even for a tailwind entry", async () => {
		const outDir = await makeOut();
		const entry = `${outDir}/plain.css`;
		await Bun.write(entry, "@tailwind base;\n.a{color:red}\n");
		const out = await buildCss({
			css: { entry, tailwind: false },
			appDir: outDir,
			clientOutDir: `${outDir}/client`,
			publicPrefix: "/_sordo/client/",
			mode: "development",
			loadTailwind: () => {
				throw new Error("should not load");
			},
		});
		expect(out.href).toMatch(/^\/_sordo\/client\/plain-[a-z0-9]+\.css$/);
	});
});

test("public/ inline assets are revalidated, not immutable", () => {
	const res = inlineAssetResponse({
		type: "text/plain",
		body: "hi",
		base64: false,
		mutable: true,
	});
	expect(res.headers.get("cache-control")).not.toContain("immutable");
});

test("css build failure surfaces the missing package", async () => {
	const out = await makeOut();
	const entry = `${out}/missing.css`;
	await Bun.write(entry, '@import "definitely-not-installed-pkg";\n');
	await expect(
		buildCss({
			css: { entry, tailwind: false },
			appDir: out,
			clientOutDir: `${out}/client`,
			publicPrefix: "/_sordo/client/",
			mode: "development",
		}),
	).rejects.toThrow(/definitely-not-installed-pkg/);
});

test("missingPackageHint names the package from bun-plugin-tailwind's log", () => {
	const hint = missingPackageHint(
		"Can't resolve 'tailwindcss' in '/app/styles'",
	);
	expect(hint).toContain("tailwindcss");
	expect(hint).toContain("bun add -d tailwindcss");
});

test("missingPackageHint reduces subpaths to the package and skips relative imports", () => {
	const hint = missingPackageHint(
		'Could not resolve: "@scope/pkg/sub"\nCould not resolve: "./local.css"',
	);
	expect(hint).toContain("bun add -d @scope/pkg`");
	expect(hint).not.toContain("local");
	expect(missingPackageHint("syntax error")).toBe("");
});

test("missingPackageHint ignores missing assets, aliases and builtins", () => {
	expect(missingPackageHint("Can't resolve 'images/bg.png' in '/app'")).toBe(
		"",
	);
	expect(missingPackageHint('Could not resolve: "@/components/x"')).toBe("");
	expect(missingPackageHint('Could not resolve: "node:fs"')).toBe("");
});

test("binary inline assets decode to their original bytes", async () => {
	const res = inlineAssetResponse({
		type: "image/png",
		body: Buffer.from([0, 1, 254, 255]).toString("base64"),
		base64: true,
	});
	expect(res.headers.get("content-type")).toBe("image/png");
	expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([
		0, 1, 254, 255,
	]);
});

test("url() fonts are emitted as hashed files, not inlined", async () => {
	const out = await makeOut();
	const font = crypto.getRandomValues(new Uint8Array(20_000));
	await Bun.write(`${out}/src/fonts/plex-latin.woff2`, font);
	await Bun.write(
		`${out}/src/app.css`,
		'@font-face{font-family:P;src:url("./fonts/plex-latin.woff2") format("woff2")}\n',
	);
	const built = await buildCss({
		css: { entry: `${out}/src/app.css`, tailwind: false },
		appDir: out,
		clientOutDir: `${out}/client`,
		publicPrefix: "/_sordo/client/",
		mode: "production",
	});
	const sheet = built.files.find((f) => f.url === built.href);
	const text = await Bun.file(sheet?.path ?? "").text();
	expect(text).not.toContain("data:font");
	const fontFile = built.files.find((f) => f.url.endsWith(".woff2"));
	expect(fontFile?.url).toMatch(
		/^\/_sordo\/client\/plex-latin-[a-z0-9]{8}\.woff2$/,
	);
	expect(text).toContain(`./${fontFile?.url.split("/").pop()}`);
	expect(await Bun.file(fontFile?.path ?? "").bytes()).toEqual(font);
});

test("extractDataUrls keeps small non-font data URIs inline", () => {
	const small = Buffer.from("<svg/>").toString("base64");
	const big = Buffer.alloc(5000, 1).toString("base64");
	const css = `.a{background:url(data:image/svg+xml;base64,${small})}.b{background:url("data:image/png;base64,${big}")}`;
	const { css: out, assets } = extractDataUrls(css);
	expect(out).toContain(`data:image/svg+xml;base64,${small}`);
	expect(assets).toHaveLength(1);
	expect(assets[0]?.file).toMatch(/^asset-[a-z0-9]{8}\.png$/);
	expect(out).toContain(`url("./${assets[0]?.file}")`);
});

describe("url() forms in the css entry (#120)", () => {
	test("extracts an inlined font that carries a fragment, keeping it", () => {
		const b64 = Buffer.from("font-bytes").toString("base64");
		const { css, assets } = extractDataUrls(
			`a{src:url("data:font/ttf;base64,${b64}#iefix")}`,
		);
		expect(assets).toHaveLength(1);
		expect(css).toBe(`a{src:url("./${assets[0]?.file}#iefix")}`);
	});

	test("emits fragment references as files and leaves root-absolute URLs", async () => {
		const dir = await makeOut();
		await Bun.write(`${dir}/a.ttf`, "f".repeat(9000));
		await Bun.write(
			`${dir}/app.css`,
			'@font-face{font-family:a;src:url("./a.ttf#iefix")}\n@font-face{font-family:b;src:url("/fonts/pub.woff2")}\n.c{background:url(/img/x.png#y)}\n',
		);
		const { files } = await buildCss({
			css: `${dir}/app.css`,
			appDir: dir,
			clientOutDir: `${dir}/client`,
			publicPrefix: "/_sordo/client/",
			mode: "production",
		});
		const sheet = files.find((f) => f.path.endsWith(".css"));
		const out = await Bun.file(sheet?.path ?? "").text();
		expect(out).toContain("/fonts/pub.woff2");
		expect(out).toContain("/img/x.png#y");
		expect(out).not.toContain("data:");
		expect(files.some((f) => f.path.endsWith(".ttf"))).toBeTrue();
	});
});
