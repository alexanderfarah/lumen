import assert from "node:assert/strict";
import test from "node:test";
import { extractReviewFeedback } from "./review-output.js";

const progress = "\u001b[36m⠋ Fetching PR #6023\u001b[0m\r✓ Fetched PR metadata\n";

test("drops progress-only output", () => {
	assert.equal(extractReviewFeedback(progress), "");
});

test("keeps PR annotation exports", () => {
	const annotations = [
		"# PR #6023 (integration...feature)",
		"",
		"**src/example.ts** lines 7-9 (RIGHT)",
		"",
		"Recheck authorization here.",
	].join("\n");

	assert.equal(extractReviewFeedback(`${progress}${annotations}\n`), annotations);
});

test("keeps working-tree annotation exports", () => {
	const annotations = "**src/example.ts**\n\nFile-level note.";

	assert.equal(extractReviewFeedback(`${progress}${annotations}\n`), annotations);
});
