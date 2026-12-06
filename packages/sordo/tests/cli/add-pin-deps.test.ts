import { expect, test } from "bun:test";
import { join } from "node:path";
import { planDeps } from "../../src/cli/commands/add/peer-deps.ts";

async function project(files: Record<string, string>): Promise<string> {
	const dir = (await Bun.$`mktemp -d -t sordo-pin.XXXXXX`.text()).trim();
	for (const [p, c] of Object.entries(files)) await Bun.write(join(dir, p), c);
	return dir;
}

test("installed version wins over the registry caret range", async () => {
	const dir = await project({
		"package.json": "{}",
		"node_modules/clsx/package.json": '{"version":"2.1.1"}',
	});
	const plan = await planDeps({ clsx: "^2.1.0" }, dir);
	expect(plan.added.clsx).toBe("2.1.1");
	await Bun.$`rm -rf ${dir}`.quiet();
});

test("bunfig install.exact strips the caret when nothing is installed", async () => {
	const dir = await project({
		"package.json": "{}",
		"bunfig.toml": "[install]\nexact = true\n",
	});
	const plan = await planDeps({ "lucide-react": "^0.400.0" }, dir);
	expect(plan.added["lucide-react"]).toBe("0.400.0");
	await Bun.$`rm -rf ${dir}`.quiet();
});

test("keeps the range when nothing says to pin", async () => {
	const dir = await project({ "package.json": "{}" });
	const plan = await planDeps({ clsx: "^2.1.0" }, dir);
	expect(plan.added.clsx).toBe("^2.1.0");
	await Bun.$`rm -rf ${dir}`.quiet();
});

test("an installed version outside the required range is not pinned", async () => {
	const dir = await project({
		"package.json": "{}",
		"node_modules/clsx/package.json": '{"version":"1.2.1"}',
	});
	const plan = await planDeps({ clsx: "^2.1.0" }, dir);
	expect(plan.added.clsx).toBe("^2.1.0");
	await Bun.$`rm -rf ${dir}`.quiet();
});
