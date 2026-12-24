/**
 * Vault-path helpers shared across features.
 * @module utils/paths
 */

/**
 * Returns the directory part of a vault-relative path, or '' for a
 * file at the vault root.
 * @param path - Vault-relative file path
 * @returns Directory path without the trailing slash
 */
export function directoryOf(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash >= 0 ? path.slice(0, slash) : '';
}

/**
 * Returns the file name of a vault-relative path, without its folders.
 * @param path - Vault-relative file path
 * @returns The last path segment
 */
export function fileNameOf(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * Returns a file's own name without its folder or extension, the way
 * Obsidian's `TFile.basename` reads, for a path that has no TFile behind it.
 * A leading dot (`.env`) is part of the name, not an extension.
 * @param path - Vault-relative file path
 * @returns The file name with no directory and no extension
 */
export function fileStemOf(path: string): string {
	const name = fileNameOf(path);
	const dot = name.lastIndexOf('.');
	return dot > 0 ? name.slice(0, dot) : name;
}

/**
 * Where a path leads once a file or folder of the vault was renamed or moved.
 * @param path - Vault-relative path, of the renamed item or of any other
 * @param oldPath - Path of the item before the rename
 * @param newPath - Path of the item after it
 * @returns The path after the rename, or the same path when it is not affected
 */
export function movedPath(
	path: string,
	oldPath: string,
	newPath: string,
): string {
	return path === oldPath || path.startsWith(`${oldPath}/`)
		? `${newPath}${path.slice(oldPath.length)}`
		: path;
}

/**
 * Follows a rename in a list of paths. The list is changed in place, because
 * a save under way may hold the same one.
 * @param paths - Vault-relative paths
 * @param oldPath - Path of the renamed item before the rename
 * @param newPath - Path of the item after it
 * @returns Whether any path of the list moved
 */
export function movePaths(
	paths: string[],
	oldPath: string,
	newPath: string,
): boolean {
	const moved = paths.map((path) => movedPath(path, oldPath, newPath));
	const changed = moved.some((path, index) => path !== paths[index]);

	paths.splice(0, paths.length, ...moved);
	return changed;
}
