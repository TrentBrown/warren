import { z } from "zod";
import { linkSchema, scope } from "../../../src/runtime/remote/profile.ts";

const uuid = z.uuid().lowercase();
const time = z.int().positive().max(8639999999999999);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.strictObject({
	installation: uuid,
	volume: uuid,
	device: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
});
export const approval = z
	.strictObject({
		previous: linkSchema,
		identity,
		nodes: z.array(linkSchema.shape.node).min(1).max(9999),
	})
	.refine((p) => p.nodes.includes(p.previous.node) && new Set(p.nodes).size === p.nodes.length);
export type Approval = z.infer<typeof approval>;

const pod = z.strictObject({ uid: uuid, ip: linkSchema.shape.podIp, node: linkSchema.shape.node });
const facts = z.strictObject({
	at: time,
	identity,
	policy: digest,
	hostPin: digest,
	peer: linkSchema.shape.peer,
	deviceValidUntil: time,
	qualified: z.literal(true),
	owners: z.tuple([pod]),
	endpoints: z.tuple([
		z.strictObject({ uid: uuid, ip: linkSchema.shape.podIp, ready: z.literal(true) }),
	]),
	writers: z.tuple([uuid]),
	previous: z.strictObject({ uid: uuid, state: z.enum(["same", "released", "fenced"]) }),
});
export const proof = z.strictObject({
	at: time,
	scope: digest,
	result: z.enum(["absent", "returned"]),
});

export function inspect(input: unknown, pins: Approval) {
	const v = facts.parse(input);
	const [owner] = v.owners;
	const [endpoint] = v.endpoints;
	const prev = pins.previous;
	const same = owner.uid === prev.backend;
	if (
		v.identity.installation !== pins.identity.installation ||
		v.identity.device !== pins.identity.device ||
		v.identity.volume !== pins.identity.volume ||
		v.policy !== prev.policy ||
		v.hostPin !== prev.hostPin ||
		v.peer !== prev.peer ||
		!pins.nodes.includes(owner.node) ||
		owner.uid !== endpoint.uid ||
		owner.ip !== endpoint.ip ||
		owner.uid !== v.writers[0] ||
		v.previous.uid !== prev.backend ||
		(same
			? v.previous.state !== "same" || owner.ip !== prev.podIp || owner.node !== prev.node
			: v.previous.state === "same")
	)
		throw new Error("Unconfirmed relay identity");
	return {
		at: v.at,
		until: v.deviceValidUntil,
		backend: owner.uid,
		podIp: owner.ip,
		node: owner.node,
	};
}

export function bind(pins: Approval, observation: ReturnType<typeof inspect>) {
	const { backend, podIp, node } = observation;
	const link = linkSchema.parse({
		...pins.previous,
		backend,
		podIp,
		node,
		session: crypto.randomUUID(),
	});
	return { link, id: scope(link) };
}
