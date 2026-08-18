import { stripVTControlCharacters } from "node:util";

/**
 * Keep only lumen's exported annotations. Progress spinners and TUI output must
 * never become agent context.
 *
 * @param {string} output
 * @returns {string}
 */
export function extractReviewFeedback(output) {
	const lines = stripVTControlCharacters(output).replaceAll("\r", "\n").split("\n");
	const annotationHeader = /^\*\*.+\*\*(?: lines? \d+(?:-\d+)? \((?:LEFT|RIGHT)\))?$/;
	const annotationIndex = lines.findIndex((line) => annotationHeader.test(line));

	if (annotationIndex === -1) {
		return "";
	}

	let startIndex = annotationIndex;
	let previousIndex = annotationIndex - 1;

	while (previousIndex >= 0 && lines[previousIndex].trim() === "") {
		previousIndex -= 1;
	}

	if (previousIndex >= 0 && lines[previousIndex].startsWith("# ")) {
		startIndex = previousIndex;
	}

	return lines.slice(startIndex).join("\n").trim();
}
