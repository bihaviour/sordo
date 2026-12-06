import { type DevServer, setupDevClient } from "@sordo/core/dev";
import { createRenderer } from "@sordo/core/render";
import { createRouter } from "@sordo/core/router";
import { startServer } from "@sordo/core/server";

interface StartOpts {
	devServer: DevServer;
	port: number;
	host: string;
	appDir: string;
}

export default async function start(opts: StartOpts): Promise<void> {
	// Bundle islands and serve their chunks under `/_sordo/client/*`.
	// `manifest` tells the renderer which <script> to inject so islands hydrate.
	const devClient = await setupDevClient({ appDir: opts.appDir });
	const renderer = createRenderer({ manifest: devClient.manifest, dev: true });
	const router = await createRouter({ appDir: opts.appDir, renderer });

	startServer({
		port: opts.port,
		hostname: opts.host,
		dev: true,
		devServer: opts.devServer,
		routes: { ...devClient.routes, ...router.routes },
		fallback: router.fallback,
	});
}
