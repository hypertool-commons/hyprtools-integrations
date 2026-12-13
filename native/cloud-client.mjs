import { randomUUID } from "node:crypto";

/** The trusted service supplies credentials, never the REPL or a project. */
export function cloudClient(token, endpoint = "https://mcp.hypertool.app/mcp") {
	if (!/^ht_[A-Za-z0-9_-]+$/.test(token))
		throw Error("Expected a Studio Agent access token.");
	if (
		endpoint !== "https://mcp.hypertool.app/mcp" &&
		!/^https:\/\/localhost:\d{1,5}\/api\/mcp$/.test(endpoint)
	)
		throw Error("Invalid Hyprtools.app MCP origin.");

	async function tool(name, args, signal, callerId) {
		const id = randomUUID();
		const response = await fetch(endpoint, {
			method: "POST",
			redirect: "error",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json, text/event-stream",
				"Content-Type": "application/json",
				...(callerId ? { "X-Hyprtools-Lane": callerId } : {}),
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id,
				method: "tools/call",
				params: { name, arguments: args },
			}),
			signal,
		});
		if (response.status === 401 || response.status === 403)
			return {
				error: {
					ok: false,
					code: response.status === 401 ? "unauthorized" : "scope_denied",
					message: `Hyprtools.app denied ${name}. Check the configured project and token scopes.`,
					retryable: false,
				},
			};
		if (!response.ok)
			throw Error(`Hyprtools.app MCP returned HTTP ${response.status}`);
		const envelope = await response.json();
		if (envelope.id !== id || envelope.jsonrpc !== "2.0")
			throw Error("Unexpected MCP response identity.");
		if (envelope.error) throw Error(envelope.error.message);
		const { content, isError } = envelope.result;
		const text = content.find((part) => part.type === "text");
		if (!text) throw Error("Missing Studio response.");
		const result = JSON.parse(text.text);
		if (isError || result.ok === false)
			return {
				error: {
					ok: false,
					code: result.code ?? result.error ?? "studio_error",
					message: result.message ?? "Studio rejected the call.",
					retryable: result.retryable === true,
					details: result.details,
				},
			};
		if (
			result.ok &&
			(result.data === "[image]" || result.data?.screenshot === "[image]")
		) {
			const image = content.find((part) => part.type === "image");
			if (
				!image ||
				!/^image\/(png|jpeg|webp)$/.test(image.mimeType) ||
				typeof image.data !== "string" ||
				!image.data
			)
				throw Error("Missing or invalid Studio image.");
			const url = `data:${image.mimeType};base64,${image.data}`;
			if (result.data === "[image]") result.data = url;
			else result.data.screenshot = url;
		}
		return { result };
	}
	return {
		async projects() {
			const { result, error } = await tool(
				"studio_list_projects",
				{ limit: 200 },
				AbortSignal.timeout(15000),
			);
			if (error) throw Error(error.message);
			return result.projects.map((project) => project.projectId);
		},
		async call(
			{ projectId, callerId, request },
			signal = AbortSignal.timeout(310000),
		) {
			const { result, error } = await tool(
				"studio_stage_computer_call",
				{ projectId, input: request, timeoutMs: 300000 },
				signal,
				callerId,
			);
			if (error) return error;
			if (result.ok !== true || !Object.hasOwn(result, "data"))
				throw Error("Invalid cloud Computer response.");
			return result;
		},
	};
}
