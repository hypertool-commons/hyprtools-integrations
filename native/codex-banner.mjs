/** Loaded after the installed Computer plugin's native bootstrap. HyperTool is an additional app target. */
import {
	createComputerTarget,
	stageComputerQuickStart,
} from "./computer-client.mjs";
import { randomUUID } from "node:crypto";
import { computerMethods } from "./stage-computer-methods.mjs";

/** Native app discovery identifiers and display names select the same Stage target. */
export function resolveStageProject(name, projects) {
	if (typeof name !== "string") return null;
	const explicit = name.startsWith("hypertool-stage:")
		? name.slice("hypertool-stage:".length)
		: name.startsWith("HyperTool Stage: ")
			? name.slice("HyperTool Stage: ".length)
			: null;
	if (name !== "HyperTool Stage" && explicit === null) return null;
	const projectId = explicit ?? (projects.length === 1 ? projects[0] : null);
	if (!projectId || !projects.includes(projectId))
		throw new Error(
			`Select one running HyperTool Stage by its project id. Available: ${projects.join(", ") || "none"}.`,
		);
	return projectId;
}

export function install(cua, nodeRepl) {
	if (cua.getApp?.hypertoolStageTarget === true) return;
	const originalGetApp = cua.getApp.bind(cua);
	const originalGetState = cua.getState.bind(cua);
	const originalListApps = cua.listApps.bind(cua);
	const targets = new Map();
	const cloudProjects = new Set();
	let cloudGrant;
	async function service(message) {
		if (typeof nodeRepl.rpc !== "function")
			throw new Error(
				"HyperTool Stage requires the native Computer trusted service.",
			);
		return nodeRepl.rpc("hypertoolStage", message);
	}

	async function activeProjects() {
		const inventory = await service({ type: "active" });
		if (inventory.revision !== computerMethods.revision)
			throw Error(
				"Stage Computer version mismatch. Rebuild the broker, run bun scripts/stage-computer/install-codex-plugin.ts and restart Computer.",
			);
		if (
			!Array.isArray(inventory.projects) ||
			inventory.projects.some((id) => typeof id !== "string" || !id)
		)
			throw Error("Invalid Stage project inventory.");
		const remote = inventory.cloudProjects ?? [];
		for (const id of targets.keys())
			if (
				!inventory.projects.includes(id) ||
				cloudProjects.has(id) !== remote.includes(id) ||
				(cloudProjects.has(id) && cloudGrant !== inventory.cloudGrant)
			)
				targets.delete(id);
		cloudProjects.clear();
		cloudGrant = inventory.cloudGrant;
		for (const id of remote) cloudProjects.add(id);
		if (inventory.cloudError)
			await nodeRepl.write(`Hyprtools.app cloud: ${inventory.cloudError}`);
		return inventory.projects;
	}

	function image(data) {
		const match =
			/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(data);
		if (!match) throw new Error("The stage returned an invalid screenshot.");
		return Buffer.from(match[2], "base64");
	}

	function stageTarget(projectId) {
		const callerId = `codex:${randomUUID()}`;
		const stale = `Stage project ${projectId} disconnected. Reopen it and acquire a new app handle.`;
		const request = async (method, args, mutation) => {
			if (targets.get(projectId) !== target) throw Error(stale);
			const clean = [...args];
			while (clean.length && clean.at(-1) === undefined) clean.pop();
			const answer = await service({
				type: "call",
				projectId,
				...(cloudProjects.has(projectId) ? { cloud: true, cloudGrant } : {}),
				callerId,
				request: {
					version: 1,
					method,
					args: clean,
					...(mutation ? { requestId: randomUUID() } : {}),
				},
			});
			if (answer.ok === false)
				throw Object.assign(new Error(answer.message), {
					code: answer.code,
					retryable: answer.retryable === true,
					details: answer.details,
				});
			if (answer.ok !== true)
				throw new Error("The stage returned an invalid Computer answer.");
			return answer.data;
		};
		const target = createComputerTarget({
			async unavailable() {
				await activeProjects();
				return targets.get(projectId) === target ? undefined : stale;
			},
			id: randomUUID,
			request,
			signal: () => undefined,
			write: (text) => nodeRepl.write(text),
			async image(data, emit) {
				const bytes = image(data.screenshot);
				if (emit) {
					await nodeRepl.emitImage(data.screenshot);
					const notes = [
						data.frameRef && `frameRef=${data.frameRef}`,
						data.notes,
					]
						.filter(Boolean)
						.join("\n");
					if (notes) await nodeRepl.write(notes);
				}
				return bytes;
			},
			png: (_, bytes) =>
				bytes.length >= 20 &&
				bytes.readUInt32BE(0) === 0x89504e47 &&
				bytes.readUInt32BE(bytes.length - 8) === 0x49454e44,
			invalidImage: () =>
				Object.assign(
					new Error("Expected complete PNG buffers at most 8 MiB."),
					{ code: "invalid_image" },
				),
		});
		return target;
	}

	const stageApps = async () => {
		try {
			return {
				apps: (await activeProjects()).map((projectId) => ({
					displayName: `HyperTool Stage: ${projectId}`,
					id: `hypertool-stage:${projectId}`,
					isRunning: true,
				})),
			};
		} catch (error) {
			return {
				apps: [],
				error: `HyperTool Stage inventory: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
	};

	cua.getState = async (options = {}) => {
		const state = await originalGetState({ ...options, emit: false });
		const stage = await stageApps();
		const joined = {
			...state,
			apps: [...state.apps, ...stage.apps],
			...(stage.error
				? { errors: [...(state.errors ?? []), stage.error] }
				: {}),
		};
		if (options.emit !== false) await nodeRepl.write(JSON.stringify(joined));
		return joined;
	};

	cua.listApps = async (options = {}) => {
		const apps = await originalListApps({ ...options, emit: false });
		const joined = [...apps, ...(await stageApps()).apps];
		if (options.emit !== false) await nodeRepl.write(JSON.stringify(joined));
		return joined;
	};

	const getStageApp = async (name, options) => {
		if (
			typeof name !== "string" ||
			(name !== "HyperTool Stage" &&
				!name.startsWith("HyperTool Stage: ") &&
				!name.startsWith("hypertool-stage:"))
		)
			return originalGetApp(name, options);
		const projectId = resolveStageProject(name, await activeProjects());
		if (projectId === null) return originalGetApp(name, options);
		let target = targets.get(projectId);
		if (!target) {
			target = stageTarget(projectId);
			targets.set(projectId, target);
			await nodeRepl.write(stageComputerQuickStart);
			await nodeRepl.write(computerMethods.documentation);
		}
		if (options?.emit !== false)
			await target.getAXState({ disableDiffing: true });
		return target;
	};
	getStageApp.hypertoolStageTarget = true;
	cua.getApp = getStageApp;
}
