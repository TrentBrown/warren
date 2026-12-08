/**
 * Per-project stall threshold for coordinator attention (warren#27,
 * docs/design/coordinators.md): `.warren/config.yaml`
 * `attention.stallAfterMinutes`, else `DEFAULT_STALL_AFTER_MINUTES` (20).
 *
 * The attention read never fails because of a project's config: a worker
 * with no project, a project row that no longer exists, a clone that cannot
 * be read, or a config file that does not parse (the loader reports it on the
 * project's config surfaces) all use the default.
 */

import type { DefaultsConfig } from "../warren-config/schema.ts";
import { DEFAULT_STALL_AFTER_MS, type StallThresholdResolver } from "./attention.ts";

export interface StallThresholdSources {
	getProject(id: string): Promise<{ readonly localPath: string } | null>;
	loadConfig(
		projectId: string,
		projectPath: string,
	): Promise<{ readonly defaults: DefaultsConfig | null }>;
}

async function configuredMinutes(
	sources: StallThresholdSources,
	projectId: string,
): Promise<number | undefined> {
	const project = await sources.getProject(projectId);
	if (project === null) return undefined;
	const loaded = await sources.loadConfig(projectId, project.localPath);
	return loaded.defaults?.attention?.stallAfterMinutes;
}

export function createStallThresholdResolver(
	sources: StallThresholdSources,
): StallThresholdResolver {
	return async (projectId) => {
		if (projectId === null) return DEFAULT_STALL_AFTER_MS;
		try {
			const minutes = await configuredMinutes(sources, projectId);
			return minutes === undefined ? DEFAULT_STALL_AFTER_MS : minutes * 60_000;
		} catch {
			// Unreadable clone or config: fall back to the default (module doc).
			return DEFAULT_STALL_AFTER_MS;
		}
	};
}
