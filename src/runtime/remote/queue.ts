export class WorkerQueue {
	private tail: Promise<unknown> = Promise.resolve();
	// One server writer. Serialize observations and callbacks for this grant,
	// with a DB compare-and-set as the final arbiter of every transition.
	run<T>(fn: () => Promise<T>) {
		const next = this.tail.then(fn, fn);
		this.tail = next.catch(() => {});
		return next;
	}
	drain() {
		return this.tail;
	}
}
