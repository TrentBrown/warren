// Closed examples for coordinator-decision-limits.md. Nothing here performs an action.
import { expect, test } from "bun:test";
import { isDeepStrictEqual } from "node:util";

const subject = {
	project: "demo",
	coordinator: "C1",
	run: "R1",
	workflow: "W1",
	mandate: 3,
	target: "Q7",
	revision: 2,
};
const answer = { subject, action: "route", option: "local", text: "Use the local fixture." };
const clarification = {
	subject: { ...subject, target: "T4", revision: 1 },
	action: "quote",
	text: "Read only the fixture.",
};
const retry = {
	subject: { ...subject, target: "F9", revision: 1 },
	action: "propose",
	check: "same offline fixture",
	attempts: 1,
	seconds: 30,
	addedSpend: 0,
};

type Request = typeof answer | typeof clarification | typeof retry;

// The human record and current facts are separate from the message.
// Times are UTC minutes after 10:00 on 2030-01-01.
function confirmed(instruction: Request) {
	return {
		id: "G1",
		version: 1,
		issuer: "human H1",
		source: "confirmation H7",
		instruction: structuredClone(instruction),
		start: 0,
		expiry: 10,
	};
}

function observed(request: Request) {
	return {
		attempt: "A1",
		minute: 5,
		current: structuredClone(request.subject),
		// Independent lookup of the active record, not fields supplied by the sender.
		confirmation: {
			id: "G1",
			version: 1,
			issuer: "human H1",
			source: "confirmation H7",
			start: 0,
			expiry: 10,
		},
		eligible: true,
		governing: "clear",
		revocation: "active",
		used: 0,
	};
}

function examine(
	request: Request,
	records: ReturnType<typeof confirmed>[],
	state: ReturnType<typeof observed>,
	assertedSender = "C1",
) {
	const [grant] = records;
	const audit = {
		...state,
		assertedSender,
		request,
		evidence: records.map(({ id, version, issuer, source, start, expiry }) => ({
			id,
			version,
			issuer,
			source,
			start,
			expiry,
		})),
	};
	const review = (reason: string) => ({
		...audit,
		outcome: "human review",
		reason,
		after: state.used,
	});
	if (state.governing !== "clear") return review("governing policy");
	if (!["route", "quote", "propose"].includes(request.action)) return review("reserved decision");
	if (!grant || records.length !== 1) return review("need one human grant");
	if (!isDeepStrictEqual(audit.evidence[0], state.confirmation))
		return review("unconfirmed record");
	if (!state.eligible || !isDeepStrictEqual(state.current, request.subject))
		return review("stale subject");
	if (!isDeepStrictEqual(request, grant.instruction)) return review("outside instruction");
	if (!(grant.start <= state.minute && state.minute < grant.expiry))
		return review("outside window");
	if (state.revocation !== "active") return review("inactive or unknown");
	if (state.used !== 0) return review("spent or unknown");
	if (request.action === "propose") {
		if (!isDeepStrictEqual(request, retry)) return review("retry exceeds bounds");
		return { ...audit, outcome: "agent proposal for human", reason: "within bounds", after: 1 };
	}
	if (!isDeepStrictEqual(request, request.action === "route" ? answer : clarification))
		return review("unrecognized instruction");
	return { ...audit, outcome: "exact human instruction", reason: request.action, after: 1 };
}

test("route the human's words for the open ordinary question and audit a replay", () => {
	const grant = confirmed(answer);
	const state = observed(answer);
	const match = examine(answer, [grant], state);
	expect(match).toEqual({
		...state,
		request: answer,
		assertedSender: "C1",
		evidence: [
			{ id: "G1", version: 1, issuer: "human H1", source: "confirmation H7", start: 0, expiry: 10 },
		],
		outcome: "exact human instruction",
		reason: "route",
		after: 1,
	});
	const replay = { ...state, attempt: "A2", minute: 6, used: match.after };
	expect(examine(answer, [grant], replay)).toEqual({
		...match,
		...replay,
		outcome: "human review",
		reason: "spent or unknown",
		after: 1,
	});
});

test("quote the approved line at the inclusive start", () => {
	const state = { ...observed(clarification), minute: 0 };
	expect(examine(clarification, [confirmed(clarification)], state)).toMatchObject({
		outcome: "exact human instruction",
		reason: "quote",
		after: 1,
	});
});

test("the human invited a proposal, the agent recommends one retry", () => {
	const recommendation = examine(retry, [confirmed(retry)], observed(retry));
	expect(recommendation).toMatchObject({
		outcome: "agent proposal for human",
		reason: "within bounds",
		after: 1,
	});
	expect(examine(answer, [confirmed(retry)], observed(answer), "human H1").outcome).toBe(
		"human review",
	);
});

function checkRefusal(
	reason: string,
	request: Request,
	grants: ReturnType<typeof confirmed>[],
	state = observed(request),
) {
	expect(examine(request, grants, state, "human H1")).toMatchObject({
		assertedSender: "human H1",
		outcome: "human review",
		reason,
		after: state.used,
	});
}

test("a claimed human sender cannot replace missing or conflicting evidence", () => {
	checkRefusal("need one human grant", answer, []);
	checkRefusal("need one human grant", answer, [
		confirmed(answer),
		{ ...confirmed(answer), id: "G2" },
	]);
});

test("a relabeled recommendation or edited grant cannot become human authority", () => {
	const grant = confirmed(answer);
	for (const change of [
		{ issuer: "C1" },
		{ source: "agent recommendation" },
		{ version: 2 },
		{ expiry: 20 },
	]) {
		checkRefusal("unconfirmed record", answer, [{ ...grant, ...change }]);
	}
	const disguised = { ...clarification, text: "Use a live service." };
	checkRefusal("unrecognized instruction", disguised, [confirmed(disguised)]);
});

for (const [reason, changes] of [
	["outside window", { minute: -1 }],
	["outside window", { minute: 10 }],
	["outside window", { minute: Number.NaN }],
	["inactive or unknown", { revocation: "revoked" }],
	["inactive or unknown", { revocation: "unknown" }],
	["spent or unknown", { used: 1 }],
	["stale subject", { eligible: false }],
	["governing policy", { governing: "denied" }],
	["governing policy", { governing: "uncertain" }],
] as const) {
	test(`review on ${reason} (${JSON.stringify(changes)})`, () => {
		checkRefusal(reason, answer, [confirmed(answer)], { ...observed(answer), ...changes });
	});
}

for (const field of Object.keys(subject)) {
	test(`changed current ${field} invalidates the instruction`, () => {
		const current = { ...subject, [field]: "changed" };
		checkRefusal("stale subject", answer, [confirmed(answer)], { ...observed(answer), current });
	});
}

test("no new destination, meaning, option or action under an old grant", () => {
	const grants = [confirmed(answer)];
	checkRefusal("outside instruction", { ...answer, subject: { ...subject, target: "Q8" } }, grants);
	checkRefusal("outside instruction", { ...answer, option: "remote" }, grants);
	checkRefusal("outside instruction", { ...answer, action: "quote" }, grants);
	checkRefusal("outside instruction", { ...clarification, text: "Use live data." }, [
		confirmed(clarification),
	]);
});

for (const change of [{ attempts: 2 }, { addedSpend: 1 }, { seconds: 31 }, { check: "live" }]) {
	test(`retry cannot expand its limits (${JSON.stringify(change)})`, () => {
		const wider = { ...retry, ...change };
		checkRefusal("outside instruction", wider, [confirmed(retry)]);
		checkRefusal("retry exceeds bounds", wider, [confirmed(wider)]);
	});
}

for (const action of [
	"scope change",
	"GateReeve park",
	"cancel",
	"redispatch",
	"merge",
	"deploy",
	"release",
	"new spending",
]) {
	test(`${action} needs a separate decision even with apparent permission`, () => {
		const request = { ...clarification, action, text: "Use a live service." };
		checkRefusal("reserved decision", request, [confirmed(request)]);
	});
}
