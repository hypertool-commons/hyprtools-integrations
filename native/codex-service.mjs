/** Native Computer trusted-service endpoint. Credentials and network I/O stay outside the REPL. */
import { computerMethods } from "./stage-computer-methods.mjs";
import { cloudClient } from "./cloud-client.mjs";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export function brokerPort(value) {
	const port = value === undefined || value === "" ? 3002 : Number(value);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("Invalid Stage broker port.");
	return port;
}

const endpoint = `http://127.0.0.1:${brokerPort(process.env.STAGE_COMPUTER_LOCAL_PORT)}`;
const tokenPath = join(
	process.env.CODEX_HOME ?? join(homedir(), ".codex"),
	"stage-computer-token",
);
let connection;
const callers = new Map();
const cloudPath = join(
	process.env.CODEX_HOME ?? homedir() + "/.codex",
	"hyprtools-cloud-token",
);
let cloud;
let credential;
let grant;
async function configuredCloud() {
	const token = await readFile(cloudPath, "utf8").catch((error) => {
		if (error.code === "ENOENT") return "";
		throw error;
	});
	if (token !== credential) {
		cloud = token ? cloudClient(token.trim()) : undefined;
		credential = token;
		grant = token ? randomUUID() : undefined;
	}
	return cloud;
}
async function inventory() {
	const configured = await configuredCloud();
	const [local, remote] = await Promise.allSettled([
		localInventory(),
		configured?.projects(),
	]);
	if (configured !== cloud)
		throw Error(
			"Cloud access changed during discovery. Refresh the Stage inventory.",
		);
	if (local.status === "rejected" && !configured) throw local.reason;
	if (
		local.status === "fulfilled" &&
		local.value.revision !== computerMethods.revision
	)
		throw Error(
			"Stage Computer version mismatch. Update the local broker and restart Computer.",
		);
	if (
		remote.status === "rejected" &&
		(local.status === "rejected" || !local.value.projects.length)
	)
		throw remote.reason;
	const localIds = local.status === "fulfilled" ? local.value.projects : [];
	const cloudIds =
		remote.status === "fulfilled" && remote.value
			? remote.value.filter((id) => !localIds.includes(id))
			: [];
	return {
		projects: [...localIds, ...cloudIds],
		cloudProjects: cloudIds,
		cloudGrant: grant,
		revision: computerMethods.revision,
		...(remote.status === "rejected"
			? { cloudError: remote.reason.message }
			: {}),
	};
}

async function brokerFetch(path, options) {
	try {
		return await fetch(endpoint + path, options);
	} catch (error) {
		const code = error?.cause?.code;
		if (typeof code !== "string" || !/^[A-Z0-9_]+$/.test(code)) throw error;
		throw new Error(`Stage broker ${path} at ${endpoint} failed: ${code}`, {
			cause: error,
		});
	}
}

async function headers() {
	return {
		Authorization: `Bearer ${(await readFile(tokenPath, "utf8")).trim()}`,
		"X-Stage-Computer-Revision": computerMethods.revision,
	};
}

function checkVersion(response) {
	if (response.status === 409)
		throw Error(
			"Stage Computer version mismatch. Run bun scripts/stage-computer/install-codex-plugin.ts and restart Computer.",
		);
}

function connect() {
	if (connection) return connection;
	const controller = new AbortController();
	const opening = (async () => {
		const timeout = setTimeout(() => controller.abort(), 5_000);
		let reader;
		try {
			const response = await brokerFetch("/session", {
				headers: await headers(),
				signal: controller.signal,
			});
			checkVersion(response);
			if (!response.ok || !response.body)
				throw new Error(
					`HyperTool Stage connection returned ${response.status}`,
				);
			reader = response.body.getReader();
			let text = "";
			const decoder = new TextDecoder();
			while (!text.includes("\n")) {
				const part = await reader.read();
				if (part.done)
					throw new Error("HyperTool Stage connection closed during startup.");
				text += decoder.decode(part.value, { stream: true });
			}
			const { sessionId } = JSON.parse(text.slice(0, text.indexOf("\n")));
			if (typeof sessionId !== "string")
				throw new Error("Invalid HyperTool Stage connection.");
			void (async () => {
				try {
					while (!(await reader.read()).done) {}
				} catch {
					/* A closed response ends its owned gestures in the broker. */
				} finally {
					if (connection === opening) connection = undefined;
				}
			})();
			return sessionId;
		} catch (error) {
			controller.abort();
			if (connection === opening) connection = undefined;
			throw error;
		} finally {
			clearTimeout(timeout);
		}
	})();
	connection = opening;
	return opening;
}

async function post(body, signal) {
	if (body.cloud) return body.cloud.call(body, signal);
	const response = await brokerFetch("/call", {
		method: "POST",
		headers: { ...(await headers()), "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal: signal ?? AbortSignal.timeout(computerMethods.transportTimeoutMs),
	});
	checkVersion(response);
	if (!response.ok)
		throw new Error(`HyperTool Stage broker returned ${response.status}`);
	return response.json();
}

function turnMetadata() {
	let meta = globalThis.nodeRepl?.requestMeta?.["x-codex-turn-metadata"];
	if (typeof meta === "string") {
		try {
			meta = JSON.parse(meta);
		} catch {
			return {};
		}
	}
	return meta && typeof meta === "object" ? meta : {};
}

globalThis.nodeRepl?.addTurnEndedHandler?.({
	timeoutMs: 5_000,
	run: async (event) => {
		await Promise.all(
			[...callers].map(async ([key, caller]) => {
				if (
					caller.turn.session_id &&
					(caller.turn.session_id !== event.session_id ||
						caller.turn.turn_id !== event.turn_id)
				)
					return;
				const answer = await post(
					{
						...caller.body,
						request: { version: 1, method: "cancelGesture", args: [] },
					},
					AbortSignal.timeout(4_000),
				);
				if (answer.ok && callers.get(key) === caller) callers.delete(key);
			}),
		);
	},
});

export function brokerRequest(message) {
	if (!message || typeof message !== "object")
		throw new Error("Invalid Stage service request.");
	if (message.type === "active") return { path: "/active" };
	if (
		message.type !== "call" ||
		typeof message.projectId !== "string" ||
		!/^[a-z0-9]{1,128}$/.test(message.projectId) ||
		typeof message.callerId !== "string" ||
		!/^codex:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
			message.callerId,
		) ||
		!message.request ||
		typeof message.request !== "object" ||
		message.request.version !== 1 ||
		typeof message.request.method !== "string" ||
		!Array.isArray(message.request.args)
	)
		throw new Error("Invalid Stage service request.");
	return {
		path: "/call",
		body: {
			projectId: message.projectId,
			callerId: message.callerId,
			request: {
				version: 1,
				method: message.request.method,
				args: message.request.args,
				...(message.request.requestId
					? { requestId: message.request.requestId }
					: {}),
			},
		},
	};
}

async function localInventory() {
	const response = await brokerFetch("/active", {
		headers: await headers(),
		signal: AbortSignal.timeout(5_000),
	});
	checkVersion(response);
	if (!response.ok)
		throw new Error(`HyperTool Stage broker returned ${response.status}`);
	return response.json();
}

export async function handleRpc(message) {
	const { body } = brokerRequest(message);
	if (!body) return inventory();
	const configured = message.cloud ? await configuredCloud() : undefined;
	if (message.cloud && (!configured || message.cloudGrant !== grant))
		throw Error("Cloud access changed. Refresh the Stage inventory.");
	const owned = message.cloud
		? { ...body, cloud: configured }
		: { ...body, sessionId: await connect() };
	const key = `${body.projectId}:${body.callerId}`;
	if (
		!configured ||
		body.request.method === "pointerDown" ||
		body.request.method === "keyDown"
	)
		callers.set(key, { body: owned, turn: turnMetadata() });
	try {
		const result = await post(owned);
		if (result.ok && body.request.method === "cancelGesture")
			callers.delete(key);
		return result;
	} catch (error) {
		if (configured && !callers.has(key)) throw error;
		try {
			await post(
				{
					...owned,
					request: { version: 1, method: "cancelGesture", args: [] },
				},
				AbortSignal.timeout(4_000),
			);
		} catch {}
		if (message.cloud) throw error;
		const code = error?.cause?.code;
		throw new Error(
			`HyperTool Stage broker connection failed${typeof code === "string" ? ` (${code})` : ""}`,
			{ cause: error },
		);
	}
}
