import { isAbsolute, relative, sep } from "node:path";

export function isPathInside(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * Project roots may be explicitly listed in account.allowedRoots.
 * Worker workspaces must remain strict descendants so a worker cannot claim
 * an entire allowed root as its workspace.
 */
export function isPathWithinAllowedRoots(
  candidate: string,
  roots: string[],
  allowRootItself = false,
): boolean {
  return roots.some(
    (root) => isPathInside(root, candidate) && (allowRootItself || root !== candidate),
  );
}
