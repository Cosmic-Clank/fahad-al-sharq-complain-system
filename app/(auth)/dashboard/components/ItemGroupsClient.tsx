"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, FolderTree, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { Card } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import EmptyState from "@/components/EmptyState";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { buildGroupTree, descendantIds, flattenTree, groupOptions, ITEM_GROUP_MESSAGES, MAX_GROUP_NAME, type ItemGroupNode, type ItemGroupRow } from "@/lib/item-groups";
import { GroupSelect } from "./GroupSelect";
import { createItemGroup, deleteItemGroup, reorderItemGroup, updateItemGroup } from "./item-group-actions";

const ROOT = "root";

/** The groups with `id` swapped with its neighbour among its siblings (what reorderItemGroup does on the server: renumber the siblings 0..n). */
function moveGroup(rows: ItemGroupRow[], id: number, direction: "up" | "down"): ItemGroupRow[] {
	const moved = rows.find((r) => r.id === id);
	if (!moved) return rows;
	const order = flattenTree(buildGroupTree(rows))
		.filter((n) => n.parentId === moved.parentId)
		.map((n) => n.id);
	const index = order.indexOf(id);
	const target = direction === "up" ? index - 1 : index + 1;
	if (index < 0 || target < 0 || target >= order.length) return rows;
	[order[index], order[target]] = [order[target], order[index]];
	return rows.map((r) => (r.parentId === moved.parentId ? { ...r, sortOrder: order.indexOf(r.id) } : r));
}

const groupFormSchema = z.object({
	name: z.string().trim().min(1, ITEM_GROUP_MESSAGES.nameRequired).max(MAX_GROUP_NAME, `Must be at most ${MAX_GROUP_NAME} characters long`),
	parent: z.string(),
});
type GroupFormValues = z.infer<typeof groupFormSchema>;

/** What the dialog is doing: a new group (optionally under `parentId`), or editing an existing one. */
type DialogState = { mode: "create"; parentId: number | null } | { mode: "edit"; group: ItemGroupNode } | null;

export default function ItemGroupsClient({ groups, ungroupedItems, role }: { groups: ItemGroupRow[]; ungroupedItems: number; role: "admin" | "inventory_manager" }) {
	const router = useRouter();
	const base = inventoryBasePath(role);
	// Moving a group up or down is shown at once (tier B in docs/ARCHITECTURE.md, "Save feedback"): the guess is dropped when the
	// action settles, so a failure puts the row back by itself (and a toast says why). It is only an order, so it is easy to undo.
	const [reordering, startReorder] = React.useTransition();
	const [shownGroups, applyMove] = React.useOptimistic(groups, (current: ItemGroupRow[], move: { id: number; direction: "up" | "down" }) => moveGroup(current, move.id, move.direction));
	const tree = React.useMemo(() => buildGroupTree(shownGroups), [shownGroups]);
	const flat = React.useMemo(() => flattenTree(tree), [tree]);
	const [collapsed, setCollapsed] = React.useState<Set<number>>(new Set());
	const [dialog, setDialog] = React.useState<DialogState>(null);
	const [deleting, setDeleting] = React.useState<ItemGroupNode | null>(null);
	const [busy, setBusy] = React.useState(false);

	// Rows hidden because an ancestor is collapsed
	const hiddenIds = React.useMemo(() => {
		const hidden = new Set<number>();
		for (const node of flat) {
			if (collapsed.has(node.id)) for (const d of descendantIds(groups, node.id)) if (d !== node.id) hidden.add(d);
		}
		return hidden;
	}, [flat, collapsed, groups]);

	const toggle = (id: number) =>
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	const siblingsOf = (node: ItemGroupNode) => flat.filter((n) => n.parentId === node.parentId);

	const reorder = (node: ItemGroupNode, direction: "up" | "down") =>
		startReorder(async () => {
			applyMove({ id: node.id, direction });
			try {
				const result = await reorderItemGroup(node.id, direction);
				if (result.success) router.refresh();
				else toast.error(result.message);
			} catch (error) {
				console.error("Action failed:", error);
				toast.error("Something went wrong. Please try again.");
			}
		});

	const confirmDelete = async () => {
		if (!deleting) return;
		setBusy(true);
		try {
			const result = await deleteItemGroup(deleting.id);
			if (result.success) {
				toast.success(result.message);
				router.refresh();
			} else {
				toast.error(result.message);
			}
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setBusy(false);
			setDeleting(null);
		}
	};

	const totalItems = groups.reduce((sum, g) => sum + g.directItems, 0);

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={FolderTree}
				title='Item Groups'
				description='Organise items into main groups and subgroups. Counts include the items in every subgroup below.'
				action={
					<div className='flex flex-wrap gap-2'>
						{flat.length > 0 && (
							<>
								<Button variant='outline' onClick={() => setCollapsed(new Set())}>
									Expand all
								</Button>
								<Button variant='outline' onClick={() => setCollapsed(new Set(flat.filter((n) => n.children.length > 0).map((n) => n.id)))}>
									Collapse all
								</Button>
							</>
						)}
						<Button className='gap-2' onClick={() => setDialog({ mode: "create", parentId: null })}>
							<Plus className='h-4 w-4' />
							Add Main Group
						</Button>
					</div>
				}
			/>

			{flat.length === 0 ? (
				<EmptyState>No groups yet. Click &ldquo;Add Main Group&rdquo; to start your tree.</EmptyState>
			) : (
				<Card className='p-0 overflow-hidden'>
					<ul className='divide-y'>
						{flat.map((node) => {
							if (hiddenIds.has(node.id)) return null;
							const siblings = siblingsOf(node);
							const position = siblings.findIndex((s) => s.id === node.id);
							const isCollapsed = collapsed.has(node.id);
							const hasChildren = node.children.length > 0;
							return (
								<li key={node.id} data-testid={`group-row-${node.id}`} className='flex flex-wrap items-center gap-2 px-3 py-2 hover:bg-gray-50'>
									<div className='flex items-center gap-1 min-w-0 flex-1' style={{ paddingLeft: node.depth * 24 }}>
										{hasChildren ? (
											<button type='button' onClick={() => toggle(node.id)} aria-expanded={!isCollapsed} className='p-1 rounded hover:bg-gray-200 text-gray-600' aria-label={isCollapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}>
												{isCollapsed ? <ChevronRight className='h-4 w-4' /> : <ChevronDown className='h-4 w-4' />}
											</button>
										) : (
											<span className='inline-block w-6' />
										)}
										{hasChildren && !isCollapsed ? <FolderOpen className='h-4 w-4 text-amber-500 shrink-0' /> : <Folder className='h-4 w-4 text-amber-500 shrink-0' />}
										<span className='font-medium truncate' title={node.path}>
											{node.name}
										</span>
										<Link
											href={`${base}?group=${node.id}`}
											title={`${node.directItems} item(s) directly in this group, ${node.totalItems} including subgroups. Click to list them.`}
											className='ml-2'>
											<Badge variant='secondary' className='hover:bg-secondary/70' translate='no'>
												{node.totalItems}
												{node.totalItems !== node.directItems && <span className='text-muted-foreground'>&nbsp;({node.directItems})</span>}
											</Badge>
										</Link>
									</div>
									<div className='flex items-center gap-1'>
										<Button variant='ghost' size='icon' className='h-8 w-8' disabled={busy || reordering || position <= 0} onClick={() => reorder(node, "up")} aria-label={`Move ${node.name} up`} title='Move up'>
											<ArrowUp className='h-4 w-4' />
										</Button>
										<Button variant='ghost' size='icon' className='h-8 w-8' disabled={busy || reordering || position === siblings.length - 1} onClick={() => reorder(node, "down")} aria-label={`Move ${node.name} down`} title='Move down'>
											<ArrowDown className='h-4 w-4' />
										</Button>
										<Button variant='outline' size='sm' className='gap-1' onClick={() => setDialog({ mode: "create", parentId: node.id })}>
											<FolderPlus className='h-3.5 w-3.5' />
											Subgroup
										</Button>
										<Button variant='outline' size='sm' className='gap-1' onClick={() => setDialog({ mode: "edit", group: node })}>
											<Pencil className='h-3.5 w-3.5' />
											Rename / Move
										</Button>
										<Button variant='outline' size='sm' className='gap-1 text-red-600 hover:text-red-700' disabled={busy} onClick={() => setDeleting(node)}>
											<Trash2 className='h-3.5 w-3.5' />
											Delete
										</Button>
									</div>
								</li>
							);
						})}
					</ul>
					<div className='flex flex-wrap items-center justify-between gap-2 border-t bg-gray-50 px-4 py-2 text-sm text-gray-600'>
						<span>
							<span translate='no'>{groups.length}</span> group(s) · <span translate='no'>{totalItems}</span> item(s) in a group
						</span>
						<Link href={`${base}?group=none`} className='text-primary hover:underline'>
							<span translate='no'>{ungroupedItems}</span> item(s) not in any group
						</Link>
					</div>
				</Card>
			)}

			<GroupDialog state={dialog} groups={groups} onClose={() => setDialog(null)} />

			<AlertDialog open={deleting !== null} onOpenChange={(open) => !open && !busy && setDeleting(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete group</AlertDialogTitle>
						<AlertDialogDescription>
							Delete <span className='font-semibold'>{deleting?.path}</span>? Only an empty group can be deleted: if it still has items or subgroups you will be asked to move them first. No items are ever deleted.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter className='gap-2'>
						<AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
						<AlertDialogAction asChild>
							<PendingButton
								pending={busy}
								className='bg-red-600 hover:bg-red-700'
								onClick={(e) => {
									e.preventDefault(); // keep the dialog open, with the spinner, until the server answers
									void confirmDelete();
								}}>
								Delete Group
							</PendingButton>
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/** Add a group (main group or subgroup) or rename / move an existing one. */
function GroupDialog({ state, groups, onClose }: { state: DialogState; groups: ItemGroupRow[]; onClose: () => void }) {
	const router = useRouter();
	const [saving, setSaving] = React.useState(false);
	const form = useForm<GroupFormValues>({ resolver: zodResolver(groupFormSchema), defaultValues: { name: "", parent: ROOT } });
	const options = React.useMemo(() => groupOptions(groups), [groups]);

	const editing = state?.mode === "edit" ? state.group : null;
	// A group can't become a child of itself or of anything below it
	const excluded = React.useMemo(() => (editing ? descendantIds(groups, editing.id) : undefined), [editing, groups]);

	React.useEffect(() => {
		if (!state) return;
		if (state.mode === "create") form.reset({ name: "", parent: state.parentId === null ? ROOT : String(state.parentId) });
		else form.reset({ name: state.group.name, parent: state.group.parentId === null ? ROOT : String(state.group.parentId) });
	}, [state, form]);

	const onSubmit = async (values: GroupFormValues) => {
		if (!state) return;
		const parentId = values.parent === ROOT ? null : Number(values.parent);
		setSaving(true);
		try {
			const result = state.mode === "create" ? await createItemGroup({ name: values.name, parentId }) : await updateItemGroup(state.group.id, { name: values.name, parentId });
			if (!result.success) {
				toast.error(result.message);
				return;
			}
			toast.success(result.message);
			onClose();
			router.refresh();
		} catch (error) {
			console.error("Action failed:", error);
			toast.error("Something went wrong. Please try again.");
		} finally {
			setSaving(false);
		}
	};

	// Keep showing the last mode while the dialog fades out, so the title doesn't flip as it closes
	const lastState = React.useRef<DialogState>(null);
	if (state) lastState.current = state;
	const shown = state ?? lastState.current;
	const title = shown?.mode === "edit" ? "Rename or move group" : shown?.mode === "create" && shown.parentId !== null ? "Add a subgroup" : "Add a main group";

	return (
		<Dialog open={state !== null} onOpenChange={(open) => !open && !saving && onClose()}>
			<DialogContent className='sm:max-w-md'>
				<DialogHeader>
					<DialogTitle>{title}</DialogTitle>
					<DialogDescription>{shown?.mode === "edit" ? "Change the name, or pick a different parent group to move it (with everything inside it)." : "Give the group a name. It must be different from the other groups at the same level."}</DialogDescription>
				</DialogHeader>
				<Form {...form}>
					<form onSubmit={form.handleSubmit(onSubmit)} className='grid gap-4'>
						<FormField
							control={form.control}
							name='name'
							render={({ field }) => (
								<FormItem>
									<FormLabel>
										Name <span className='text-red-500'>*</span>
									</FormLabel>
									<FormControl>
										<Input placeholder='e.g. Electrical' maxLength={MAX_GROUP_NAME} autoFocus {...field} disabled={saving} />
									</FormControl>
									<FormMessage />
								</FormItem>
							)}
						/>
						<FormField
							control={form.control}
							name='parent'
							render={({ field }) => (
								<FormItem>
									<FormLabel>Parent group</FormLabel>
									<GroupSelect options={options} value={field.value} onChange={field.onChange} excludeIds={excluded} extra={[{ value: ROOT, label: "None (main group)" }]} disabled={saving} />
									<FormMessage />
								</FormItem>
							)}
						/>
						<DialogFooter>
							<Button type='button' variant='outline' onClick={onClose} disabled={saving}>
								Cancel
							</Button>
							<PendingButton type='submit' pending={saving}>
								{shown?.mode === "edit" ? "Save" : "Add Group"}
							</PendingButton>
						</DialogFooter>
					</form>
				</Form>
			</DialogContent>
		</Dialog>
	);
}
