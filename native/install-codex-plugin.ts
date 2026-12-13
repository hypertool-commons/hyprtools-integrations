#!/usr/bin/env bun
/** Add the Stage app target through native Computer's banner and trusted-service extensions. */
import {
	renameSync,
	existsSync,
	rmSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { brokerPort } from "./codex-service.mjs";
import { cloudClient } from "./cloud-client.mjs";

const home = process.env.CODEX_HOME ?? join(homedir(), ".codex");
const grantPath = join(home, "hyprtools-cloud-token");
if (process.argv.includes("--disconnect-cloud")) {
	rmSync(grantPath, { force: true });
	console.log(
		"Removed the Hyprtools.app cloud credential. Revoke the token in Agent access to end all sessions.",
	);
	process.exit(0);
}
const pluginRoot = join(
	home,
	"plugins/cache/openai-bundled/unified-computer-use",
);
const versions = readdirSync(pluginRoot, { withFileTypes: true }).filter(
	(entry) => entry.isDirectory() && /^\d+\.\d+\.\d+$/.test(entry.name),
);
if (versions.length === 0)
	throw new Error("The native Computer plugin is not installed.");
versions.sort((a, b) =>
	b.name.localeCompare(a.name, undefined, { numeric: true }),
);
const configPath = join(pluginRoot, versions[0]!.name, ".mcp.json");
const config = JSON.parse(readFileSync(configPath, "utf8")) as {
	mcpServers?: { cua_repl?: { env?: Record<string, string> } };
};
const server = config.mcpServers?.cua_repl;
if (!server)
	throw new Error("The installed Computer plugin has no cua_repl server.");
let cloudToken: string | undefined;
if (process.argv.includes("--cloud")) {
	if (process.stdin.isTTY)
		throw Error(
			"Pipe a Studio Agent access token on stdin. Do not pass a token as an argument.",
		);
	cloudToken = (await Bun.stdin.text()).trim();
	await cloudClient(cloudToken).projects();
}
const localPort = brokerPort(
	process.env.STAGE_COMPUTER_LOCAL_PORT ??
		server.env?.STAGE_COMPUTER_LOCAL_PORT,
);
const enabledSurfaces = new Set(
	server.env?.CUA_REPL_ENABLED_SURFACES?.split(",").map((value) =>
		value.trim(),
	),
);
const serviceConfig: unknown = JSON.parse(
	server.env?.NODE_REPL_TRUSTED_SERVICES ??
		JSON.stringify({
			...(enabledSurfaces.has("browser")
				? { browser: "@oai/browser-desktop/service" }
				: {}),
			...(enabledSurfaces.has("computer") ? { sky: "@oai/sky/service" } : {}),
		}),
);
if (
	!serviceConfig ||
	typeof serviceConfig !== "object" ||
	Array.isArray(serviceConfig)
)
	throw new Error("Invalid native Computer trusted-service configuration.");
const trustedServices: Record<string, string> = {};
for (const [name, module] of Object.entries(serviceConfig)) {
	if (typeof module !== "string")
		throw new Error(`Invalid native Computer trusted service: ${name}`);
	trustedServices[name] = module;
}

const modules = [
	"codex-banner.mjs",
	"computer-client.mjs",
	"stage-computer-methods.mjs",
	"codex-service.mjs",
	"cloud-client.mjs",
].map((name) => ({ name, body: readFileSync(resolve(import.meta.dir, name)) }));
const digest = createHash("sha256");
for (const { name, body } of modules) digest.update(name).update(body);
const releaseRoot = join(home, "hypertool-stage");
mkdirSync(releaseRoot, { recursive: true, mode: 0o700 });
const release = join(releaseRoot, digest.digest("hex"));
if (!existsSync(release)) {
	const next = mkdtempSync(join(releaseRoot, "install-"));
	try {
		for (const { name, body } of modules)
			writeFileSync(join(next, name), body, { mode: 0o600, flag: "wx" });
		renameSync(next, release);
	} finally {
		if (existsSync(next)) rmSync(next, { recursive: true, force: true });
	}
}
for (const { name, body } of modules)
	if (!readFileSync(join(release, name)).equals(body))
		throw Error("Incorrect installed module: " + name);
const target = join(release, "codex-banner.mjs"),
	serviceTarget = join(release, "codex-service.mjs");
const legacy = JSON.stringify(
	pathToFileURL(join(home, "stage-computer-banner.mjs")).href,
);
const importLine = `await import(${JSON.stringify(pathToFileURL(target).href)});`;
const installLine = `await (await import(${JSON.stringify(pathToFileURL(target).href)})).install(cua, nodeRepl);`;
const nativeLine = 'await import("@oai/cua/tinyskyAlt");';
const previous = server.env?.NODE_REPL_JS_BANNER ?? nativeLine;
const base = previous
	.split("\n")
	.filter(
		(line) =>
			line !== importLine &&
			line !== installLine &&
			line !== `await import(${legacy});` &&
			line !== `await (await import(${legacy})).install(cua, nodeRepl);` &&
			!(
				line.startsWith(
					`await (await import("${pathToFileURL(releaseRoot).href}/`,
				) && line.endsWith('/codex-banner.mjs")).install(cua, nodeRepl);')
			),
	)
	.join("\n")
	.trim();
const banner = `${base}\n${installLine}`;
server.env ??= {};
server.env.STAGE_COMPUTER_LOCAL_PORT = String(localPort);
server.env.NODE_REPL_JS_BANNER = banner;
trustedServices.hypertoolStage = pathToFileURL(serviceTarget).href;
server.env.NODE_REPL_TRUSTED_SERVICES = JSON.stringify(trustedServices);
const prepared = `${configPath}.${randomUUID()}.tmp`;
try {
	writeFileSync(prepared, `${JSON.stringify(config, null, 2)}\n`, {
		flag: "wx",
		mode: 0o600,
	});
	renameSync(prepared, configPath);
} finally {
	rmSync(prepared, { force: true });
}
if (cloudToken) {
	const temporary = grantPath + "." + randomUUID();
	try {
		writeFileSync(temporary, cloudToken, { mode: 0o600, flag: "wx" });
		renameSync(temporary, grantPath);
	} finally {
		rmSync(temporary, { force: true });
	}
}
console.log(
	`Installed HyperTool Stage target and trusted service in native Computer plugin ${versions[0]!.name}. Restart the Computer plugin session to load them.`,
);
