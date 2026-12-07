/**
 * Coordinator-identity errors (docs/design/coordinators.md). The HTTP status
 * lives in `warrenStatusFor` (`src/server/errors.ts`):
 *
 *   - `CoordinatorWorkerLimitError` → 409. A dispatch would give the
 *     coordinator more than `COORDINATOR_WORKER_LIMIT` workers. No run is
 *     created; start a new coordinator.
 *
 * Malformed input raises the shared `ValidationError` (400); an unknown
 * coordinator raises `NotFoundError` (404).
 */

import { WarrenError } from "../core/errors.ts";

export class CoordinatorWorkerLimitError extends WarrenError {
	readonly code = "coordinator_worker_limit";
}
