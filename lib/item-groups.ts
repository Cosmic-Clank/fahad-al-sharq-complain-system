// Shared (client + server) helpers for the item-group tree used to classify inventory.
//
// The database stores a flat list (id, name, parentId, sortOrder); everything else —
// the tree, "Electrical › Cables" paths, descendant lookups, item counts — is derived here.
// Every walk guards against cycles, so a corrupted parent link can never hang a page.

export interface ItemGroupFlat {
	id: number;
	name: string;
	parentId: number | null;
	sortOrder: number;
}

/** A group plus the number of items directly in it (what the server returns). */
export interface ItemGroupRow extends ItemGroupFlat {
	directItems: number;
}

export interface ItemGroupNode extends ItemGroupRow {
	depth: number;
	children: ItemGroupNode[];
	/** Full path, e.g. "Electrical › Cables" */
	path: string;
	/** Items in this group and every subgroup below it */
	totalItems: number;
	/** Number of groups below this one, at any depth */
	descendantGroups: number;
}

export const PATH_SEPARATOR = " › ";
export const MAX_GROUP_NAME = 80;
/** Sentinel for "no group" in selects (Radix Select can't use an empty string as a value). */
export const NO_GROUP = "none";

export const ITEM_GROUP_MESSAGES = {
	notAuthorized: "Only admins and the inventory manager can manage item groups.",
	nameRequired: "Please enter a group name.",
	nameTaken: "A group with this name already exists here.",
	notFound: "Group not found.",
	parentNotFound: "The parent group no longer exists. Please reload the page.",
	cycle: "A group can't be moved into itself or one of its own subgroups.",
	created: "Group created.",
	updated: "Group saved.",
	moved: "Group moved.",
	deleted: "Group deleted.",
	notEmpty: "This group still has items or subgroups. Move or delete them first.",
	itemsMoved: "Items moved.",
	itemsUngrouped: "Items removed from their group.",
	noItemsSelected: "Select at least one item.",
	tooManyItems: "You can move at most 500 items at once.",
	itemsMissing: "Some of the selected items no longer exist. Please reload the page.",
	failed: "Something went wrong. Please try again.",
} as const;

function sortSiblings<T extends ItemGroupFlat>(list: T[]): T[] {
	return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id - b.id);
}

/** Builds the forest of root groups (siblings ordered by sortOrder, then name) with paths and counts. */
export function buildGroupTree(rows: ItemGroupRow[]): ItemGroupNode[] {
	const byParent = new Map<number | null, ItemGroupRow[]>();
	const ids = new Set(rows.map((r) => r.id));
	for (const row of rows) {
		// A parent that is missing from the list is treated as no parent, so nothing disappears
		const key = row.parentId !== null && ids.has(row.parentId) ? row.parentId : null;
		const list = byParent.get(key) ?? [];
		list.push(row);
		byParent.set(key, list);
	}

	const visited = new Set<number>();
	const build = (row: ItemGroupRow, depth: number, parentPath: string | null): ItemGroupNode => {
		visited.add(row.id);
		const path = parentPath === null ? row.name : `${parentPath}${PATH_SEPARATOR}${row.name}`;
		const children = sortSiblings(byParent.get(row.id) ?? [])
			.filter((c) => !visited.has(c.id))
			.map((c) => build(c, depth + 1, path));
		return {
			...row,
			depth,
			path,
			children,
			totalItems: row.directItems + children.reduce((sum, c) => sum + c.totalItems, 0),
			descendantGroups: children.reduce((sum, c) => sum + 1 + c.descendantGroups, 0),
		};
	};
	return sortSiblings(byParent.get(null) ?? []).map((r) => build(r, 0, null));
}

/** The tree flattened in display order (parents before their children). */
export function flattenTree(nodes: ItemGroupNode[]): ItemGroupNode[] {
	const out: ItemGroupNode[] = [];
	const walk = (list: ItemGroupNode[]) => {
		for (const n of list) {
			out.push(n);
			walk(n.children);
		}
	};
	walk(nodes);
	return out;
}

/** Id of the group and every group below it. */
export function descendantIds(rows: ItemGroupFlat[], rootId: number): Set<number> {
	const children = new Map<number, number[]>();
	for (const r of rows) {
		if (r.parentId === null) continue;
		const list = children.get(r.parentId) ?? [];
		list.push(r.id);
		children.set(r.parentId, list);
	}
	const result = new Set<number>([rootId]);
	const stack = [rootId];
	while (stack.length) {
		const id = stack.pop()!;
		for (const child of children.get(id) ?? []) {
			if (!result.has(child)) {
				result.add(child);
				stack.push(child);
			}
		}
	}
	return result;
}

/** "Electrical › Cables" for a group id, or null when it is unknown / not given. */
export function groupPath(rows: ItemGroupFlat[], id: number | null | undefined): string | null {
	if (id === null || id === undefined) return null;
	const byId = new Map(rows.map((r) => [r.id, r]));
	const names: string[] = [];
	const seen = new Set<number>();
	let current = byId.get(id);
	if (!current) return null;
	while (current && !seen.has(current.id)) {
		seen.add(current.id);
		names.unshift(current.name);
		current = current.parentId === null ? undefined : byId.get(current.parentId);
	}
	return names.join(PATH_SEPARATOR);
}

/** Map of group id -> full path, for showing a path next to every item. */
export function pathMap(rows: ItemGroupFlat[]): Map<number, string> {
	const map = new Map<number, string>();
	for (const r of rows) map.set(r.id, groupPath(rows, r.id) ?? r.name);
	return map;
}

/** Option for a group picker: id, full path and nesting depth (for indenting). Display order = tree order. */
export interface GroupOption {
	id: number;
	path: string;
	depth: number;
}

export function groupOptions(rows: ItemGroupRow[]): GroupOption[] {
	return flattenTree(buildGroupTree(rows)).map((n) => ({ id: n.id, path: n.path, depth: n.depth }));
}
