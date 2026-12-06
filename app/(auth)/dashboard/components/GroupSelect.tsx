"use client";

import * as React from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { NO_GROUP, type GroupOption } from "@/lib/item-groups";

export interface GroupSelectExtra {
	value: string;
	label: string;
}

/**
 * Tree-aware group select: every option shows the full path ("Electrical › Cables"), listed in
 * tree order so subgroups sit under their parent. `extra` options (e.g. "All groups") come first.
 * Values are group ids as strings.
 */
export function GroupSelect({
	options,
	value,
	onChange,
	extra = [],
	excludeIds,
	disabled,
	id,
	placeholder = "Select a group",
	className,
}: {
	options: GroupOption[];
	value: string;
	onChange: (value: string) => void;
	extra?: GroupSelectExtra[];
	/** Groups that can't be picked (e.g. a group and its own subgroups when choosing its new parent) */
	excludeIds?: Set<number>;
	disabled?: boolean;
	id?: string;
	placeholder?: string;
	className?: string;
}) {
	const visible = excludeIds ? options.filter((o) => !excludeIds.has(o.id)) : options;
	return (
		<Select value={value} onValueChange={onChange} disabled={disabled}>
			<SelectTrigger id={id} className={className ?? "w-full"}>
				<SelectValue placeholder={placeholder} />
			</SelectTrigger>
			<SelectContent className='max-h-72'>
				{extra.map((e) => (
					<SelectItem key={e.value} value={e.value}>
						{e.label}
					</SelectItem>
				))}
				{visible.map((o) => (
					<SelectItem key={o.id} value={String(o.id)}>
						{o.path}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/**
 * Group picker for item forms: "" = no group. A group id that is no longer in the list
 * (deleted meanwhile) shows as "No group" instead of an empty box.
 */
export function ItemGroupPicker({ options, value, onChange, disabled, id }: { options: GroupOption[]; value: string; onChange: (value: string) => void; disabled?: boolean; id?: string }) {
	const known = value !== "" && options.some((o) => String(o.id) === value);
	return (
		<GroupSelect
			id={id}
			options={options}
			value={known ? value : NO_GROUP}
			onChange={(v) => onChange(v === NO_GROUP ? "" : v)}
			extra={[{ value: NO_GROUP, label: "No group" }]}
			disabled={disabled}
		/>
	);
}
