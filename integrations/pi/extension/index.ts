import { spawnSync } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter, Input, Key, matchesKey, type SelectItem, SelectList } from "@earendil-works/pi-tui";
import { extractReviewFeedback } from "./review-output.js";

const LUMEN_BIN = process.env.LUMEN_BIN ?? "lumen";

interface LumenResult {
	status: number | null;
	feedback: string;
	error?: string;
}

interface ReviewRequest {
	cwd?: string;
	detectPr?: boolean;
	reference?: string;
}

interface ReviewItem extends SelectItem {
	action?: "branches" | "commits" | "pull-requests" | "worktrees" | "custom";
	cwd?: string;
	request?: ReviewRequest;
}

interface PullRequest {
	baseRefName: string;
	headRefName: string;
	number: number;
	state: string;
	title: string;
	url: string;
}

function commandOutput(cwd: string, command: string, args: string[]): string {
	const result = spawnSync(command, args, { cwd, encoding: "utf8" });

	return result.status === 0 ? result.stdout.trim() : "";
}

function commitItems(cwd: string, limit: number): ReviewItem[] {
	const output = commandOutput(cwd, "git", [
		"log",
		"--all",
		`-${limit}`,
		"--date=relative",
		"--pretty=format:%H%x1f%h%x1f%s%x1f%ar%x1e",
	]);

	return output
		.split("\x1e")
		.map((record) => record.trim())
		.filter(Boolean)
		.map((record) => {
			const [hash, shortHash, subject, age] = record.split("\x1f");

			return {
				value: `commit:${hash}`,
				label: `${shortHash}  ${subject}`,
				description: age,
				request: { reference: hash },
			};
		});
}

function branchItems(cwd: string): ReviewItem[] {
	const output = commandOutput(cwd, "git", [
		"for-each-ref",
		"--sort=-committerdate",
		"--count=300",
		"--format=%(refname)%1f%(refname:short)%1f%(subject)%1f%(committerdate:relative)%1e",
		"refs/heads",
		"refs/remotes",
	]);

	return output
		.split("\x1e")
		.map((record) => record.trim())
		.filter(Boolean)
		.map((record) => record.split("\x1f"))
		.filter(([reference]) => !reference.endsWith("/HEAD"))
		.map(([reference, shortName, subject, age]) => ({
			value: `branch:${reference}`,
			label: shortName,
			description: `${subject} · ${age}`,
			request: { reference },
		}));
}

function worktreeItems(cwd: string): ReviewItem[] {
	const output = commandOutput(cwd, "git", ["worktree", "list", "--porcelain", "-z"]);

	return output
		.split("\0\0")
		.map((record) => record.split("\0"))
		.map((fields) => {
			const path = fields.find((field) => field.startsWith("worktree "))?.slice("worktree ".length);
			const branch = fields.find((field) => field.startsWith("branch "))?.slice("branch refs/heads/".length);
			const head = fields.find((field) => field.startsWith("HEAD "))?.slice("HEAD ".length, 12);

			if (!path) {
				return null;
			}

			return {
				value: `worktree:${path}`,
				label: branch ?? `detached @ ${head}`,
				description: path === cwd ? `${path} · current` : path,
				cwd: path,
			};
		})
		.filter((item): item is ReviewItem => item !== null);
}

function pullRequests(cwd: string, args: string[]): PullRequest[] {
	const output = commandOutput(cwd, "gh", [
		"pr",
		...args,
		"--json",
		"number,title,state,url,headRefName,baseRefName",
	]);

	if (!output) {
		return [];
	}

	try {
		const result = JSON.parse(output);

		return Array.isArray(result) ? result : [result];
	} catch {
		return [];
	}
}

function pullRequestItems(cwd: string): ReviewItem[] {
	return pullRequests(cwd, ["list", "--state", "all", "--limit", "100"]).map((pr) => ({
		value: `pr:${pr.number}`,
		label: `#${pr.number}  ${pr.title}`,
		description: `${pr.state.toLowerCase()} · ${pr.headRefName} → ${pr.baseRefName}`,
		request: { reference: pr.url },
	}));
}

async function pickReviewItem(
	ctx: ExtensionContext,
	title: string,
	items: ReviewItem[],
	cancelLabel: "back" | "cancel",
): Promise<ReviewItem | null> {
	return ctx.ui.custom<ReviewItem | null>((tui, theme, _keybindings, done) => {
		const input = new Input();
		input.focused = true;
		let selectList: SelectList;

		const rebuildList = () => {
			const filtered = fuzzyFilter(items, input.getValue(), (item) => `${item.label} ${item.description ?? ""}`);

			selectList = new SelectList(filtered, Math.min(12, Math.max(1, filtered.length)), {
				selectedPrefix: (text) => theme.fg("accent", text),
				selectedText: (text) => theme.bg("selectedBg", theme.fg("accent", text)),
				description: (text) => theme.fg("muted", text),
				scrollInfo: (text) => theme.fg("dim", text),
				noMatch: (text) => theme.fg("warning", text.replace("commands", "review targets")),
			});
			selectList.onSelect = (selected) => {
				done(items.find((item) => item.value === selected.value) ?? null);
			};
			selectList.onCancel = () => done(null);
		};

		rebuildList();

		return {
			render(width: number) {
				const border = theme.fg("accent", "─".repeat(Math.max(1, width)));

				return [
					border,
					theme.fg("accent", theme.bold(title)),
					theme.fg("muted", "Search"),
					...input.render(width),
					"",
					...selectList.render(width),
					"",
					theme.fg("dim", `type to filter • ↑↓ navigate • enter select • esc ${cancelLabel}`),
					border,
				];
			},
			invalidate() {
				input.invalidate();
				selectList.invalidate();
			},
			handleInput(data: string) {
				if (
					matchesKey(data, Key.up) ||
					matchesKey(data, Key.down) ||
					matchesKey(data, Key.enter) ||
					matchesKey(data, Key.escape)
				) {
					selectList.handleInput(data);
				} else {
					input.handleInput(data);
					rebuildList();
				}

				tui.requestRender();
			},
		};
	});
}

function topLevelItems(cwd: string): ReviewItem[] {
	const changedFiles = commandOutput(cwd, "git", ["status", "--short"])
		.split("\n")
		.filter(Boolean).length;
	const latestCommit = commitItems(cwd, 1)[0];
	const currentPr = pullRequests(cwd, ["view"])[0];
	const items: ReviewItem[] = [
		{
			value: "changes",
			label: "Uncommitted changes",
			description: changedFiles === 0 ? "working tree clean" : `${changedFiles} changed file${changedFiles === 1 ? "" : "s"}`,
			request: {},
		},
	];

	if (latestCommit) {
		items.push({
			...latestCommit,
			value: "latest",
			label: "Latest commit",
			description: latestCommit.label,
		});
	}

	if (currentPr) {
		items.push({
			value: "current-pr",
			label: `Current pull request  #${currentPr.number}`,
			description: currentPr.title,
			request: { detectPr: true },
		});
	}

	items.push(
		{
			value: "browse-worktrees",
			label: "Browse worktrees",
			description: "switch repository checkout, then choose review target",
			action: "worktrees",
		},
		{
			value: "browse-branches",
			label: "Browse branches",
			description: "search local and remote branch tip commits",
			action: "branches",
		},
		{
			value: "browse-commits",
			label: "Browse commits",
			description: "search recent history across all refs",
			action: "commits",
		},
		{
			value: "browse-prs",
			label: "Browse pull requests",
			description: "search open, merged, and closed PRs",
			action: "pull-requests",
		},
		{
			value: "custom",
			label: "Enter reference or range",
			description: "commit, range, branch, tag, PR number, or URL",
			action: "custom",
		},
	);

	return items;
}

async function chooseReview(ctx: ExtensionContext): Promise<ReviewRequest | undefined> {
	let cwd = ctx.cwd;

	while (true) {
		const branch = commandOutput(cwd, "git", ["branch", "--show-current"]);
		const choice = await pickReviewItem(
			ctx,
			`Lumen Review · ${branch || "detached HEAD"}`,
			topLevelItems(cwd),
			"cancel",
		);

		if (!choice) {
			return;
		}

		if (choice.request) {
			return { ...choice.request, cwd };
		}

		if (choice.action === "custom") {
			const reference = await ctx.ui.input("Commit, range, branch, tag, PR number, or URL:");

			if (reference?.trim()) {
				return { cwd, reference: reference.trim() };
			}

			continue;
		}

		const browsers = {
			branches: { items: branchItems(cwd), title: "Browse Branches" },
			commits: { items: commitItems(cwd, 200), title: "Browse Commits" },
			"pull-requests": { items: pullRequestItems(cwd), title: "Browse Pull Requests" },
			worktrees: { items: worktreeItems(cwd), title: "Browse Worktrees" },
		};
		const browser = choice.action && choice.action !== "custom" ? browsers[choice.action] : undefined;

		if (!browser?.items.length) {
			ctx.ui.notify(`No ${choice.action} found`, "warning");
			continue;
		}

		const selected = await pickReviewItem(ctx, browser.title, browser.items, "back");

		if (selected?.cwd) {
			cwd = selected.cwd;
			continue;
		}

		if (selected?.request) {
			return { ...selected.request, cwd };
		}
	}
}

function parseArguments(input: string): ReviewRequest | undefined {
	if (input === "changes") {
		return {};
	}

	if (input === "commit") {
		return { reference: "HEAD" };
	}

	if (input.startsWith("commit ")) {
		return { reference: input.slice("commit ".length).trim() };
	}

	if (input === "pr") {
		return { detectPr: true };
	}

	return input ? { reference: input } : undefined;
}

async function runLumen(ctx: ExtensionContext, request: ReviewRequest): Promise<LumenResult> {
	if (ctx.mode !== "tui") {
		throw new Error("Lumen review requires Pi TUI mode");
	}

	const args = ["diff"];

	if (request.detectPr) {
		args.push("--detect-pr");
	} else if (request.reference) {
		args.push(request.reference);
	}

	return ctx.ui.custom<LumenResult>((tui, _theme, _keybindings, done) => {
		tui.stop();
		process.stdout.write("\x1b[2J\x1b[H");

		let review: LumenResult;

		try {
			const result = spawnSync(LUMEN_BIN, args, {
				cwd: request.cwd ?? ctx.cwd,
				encoding: "utf8",
				stdio: ["inherit", "pipe", "inherit"],
			});

			review = {
				status: result.status,
				feedback: extractReviewFeedback(result.stdout ?? ""),
				error: result.error?.message,
			};
		} catch (error) {
			review = {
				status: null,
				feedback: "",
				error: error instanceof Error ? error.message : String(error),
			};
		} finally {
			tui.start();
			tui.requestRender(true);
		}

		done(review);

		return { render: () => [], invalidate: () => {} };
	});
}

function validateResult(result: LumenResult): void {
	if (result.error) {
		throw new Error(`Lumen failed: ${result.error}`);
	}

	if (result.status !== 0) {
		throw new Error(`Lumen exited with code ${result.status}`);
	}
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("lumen-review", {
		description: "Browse and review changes, commits, or pull requests with Lumen",
		getArgumentCompletions: (prefix) => {
			const options = ["changes", "commit", "pr"];
			const matches = options.filter((option) => option.startsWith(prefix));

			return matches.length > 0 ? matches.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			if (!ctx.isIdle()) {
				ctx.ui.notify("Wait for agent to finish before starting Lumen", "warning");
				return;
			}

			const input = args.trim();
			const request = input ? parseArguments(input) : await chooseReview(ctx);

			if (!request) {
				return;
			}

			if (request.reference?.startsWith("-")) {
				ctx.ui.notify("Lumen reference cannot start with '-'", "error");
				return;
			}

			try {
				const result = await runLumen(ctx, request);
				validateResult(result);

				if (result.feedback) {
					pi.sendUserMessage(`Lumen review feedback:\n${result.feedback}`);
				} else {
					ctx.ui.notify("Lumen review approved with no annotations", "info");
				}
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
