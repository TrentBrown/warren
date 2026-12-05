import { describe, expect, test } from "bun:test";
import type { QuestionView } from "@/api/question-types.ts";
import {
	answerBody,
	answerDraftProblem,
	formatAge,
	isSafeHref,
	projectLabelFor,
	READABLE_DANGER,
	stateTextClass,
} from "./question-format.ts";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");

const QUESTION = {
	options: [
		{ id: "extend", label: "Extend" },
		{ id: "direction", label: "Give direction", noteRequired: true },
	],
} as unknown as QuestionView;

describe("formatAge", () => {
	test("buckets minutes, hours and days", () => {
		expect(formatAge("2026-12-04T11:59:40.000Z", NOW)).toBe("<1m");
		expect(formatAge("2026-12-04T11:18:00.000Z", NOW)).toBe("42m");
		expect(formatAge("2026-12-04T07:00:00.000Z", NOW)).toBe("5h");
		expect(formatAge("2026-12-02T13:00:00.000Z", NOW)).toBe("47h");
		expect(formatAge("2026-12-01T12:00:00.000Z", NOW)).toBe("3d");
	});

	test("clamps future timestamps and survives bad input", () => {
		expect(formatAge("2026-12-05T12:00:00.000Z", NOW)).toBe("<1m");
		expect(formatAge("not a date", NOW)).toBe("—");
	});
});

describe("projectLabelFor", () => {
	test("shows the repository path for a registered project, else the id", () => {
		const urls = new Map([
			["prj_a", "https://github.com/o/r.git"],
			["prj_b", "https://gitlab.example/o/r"],
		]);
		expect(projectLabelFor("prj_a", urls)).toBe("o/r");
		expect(projectLabelFor("prj_b", urls)).toBe("https://gitlab.example/o/r");
		expect(projectLabelFor("prj_gone", urls)).toBe("prj_gone");
	});
});

describe("stateTextClass", () => {
	test("maps each state to a token color", () => {
		expect(stateTextClass("open")).toBe("text-(--color-warning)");
		expect(stateTextClass("answered")).toBe("text-(--color-success)");
		expect(stateTextClass("withdrawn")).toBe("text-(--color-text-3)");
	});
});

describe("isSafeHref", () => {
	test("allows only http and https", () => {
		expect(isSafeHref("https://github.com/o/r/issues/1")).toBe(true);
		expect(isSafeHref("http://localhost:8080/x")).toBe(true);
		expect(isSafeHref("javascript:alert(1)")).toBe(false);
		expect(isSafeHref("/relative")).toBe(false);
	});
});

describe("answerDraftProblem", () => {
	test("requires an option and a note for note-required options", () => {
		expect(answerDraftProblem(QUESTION, { optionId: null, note: "", labels: [] })).toBe(
			"Choose an option.",
		);
		expect(answerDraftProblem(QUESTION, { optionId: "direction", note: "  ", labels: [] })).toBe(
			'"Give direction" needs a note.',
		);
		expect(
			answerDraftProblem(QUESTION, { optionId: "direction", note: "go", labels: [] }),
		).toBeNull();
		expect(answerDraftProblem(QUESTION, { optionId: "extend", note: "", labels: [] })).toBeNull();
	});
});

describe("answerBody", () => {
	test("omits a blank note and keeps the note verbatim otherwise", () => {
		expect(answerBody({ optionId: "extend", note: " ", labels: ["false-block"] })).toEqual({
			optionId: "extend",
			labels: ["false-block"],
		});
		expect(answerBody({ optionId: "direction", note: " keep ", labels: [] })).toEqual({
			optionId: "direction",
			note: " keep ",
			labels: [],
		});
	});
});

describe("READABLE_DANGER", () => {
	test("uses the body text token, not the solid-fill danger ink", () => {
		expect(READABLE_DANGER).toBe("text-(--color-text)");
	});
});
