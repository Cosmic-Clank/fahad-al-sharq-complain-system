"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { ITEM_SEARCH_MAX } from "@/lib/item-search";

/**
 * Search box for item lists. Typing is debounced before `onSearch` fires; Clear / Escape applies at once.
 * `value` is the applied query (e.g. from the URL): when it changes from outside the box follows it.
 */
export function ItemSearchBox({ value, onSearch, placeholder = "Search by item name or code…", delayMs = 300, className }: { value: string; onSearch: (query: string) => void; placeholder?: string; delayMs?: number; className?: string }) {
	const [text, setText] = React.useState(value);
	const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

	React.useEffect(() => {
		setText(value);
	}, [value]);
	React.useEffect(
		() => () => {
			if (timer.current) clearTimeout(timer.current);
		},
		[],
	);

	const apply = (next: string) => {
		if (timer.current) clearTimeout(timer.current);
		onSearch(next.trim());
	};

	return (
		<div className={`relative ${className ?? ""}`}>
			<Search className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400' />
			<input
				type='search'
				value={text}
				maxLength={ITEM_SEARCH_MAX}
				placeholder={placeholder}
				aria-label={placeholder}
				autoComplete='off'
				data-testid='item-search'
				className='h-10 w-full rounded-md border border-input bg-white pl-9 pr-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary [&::-webkit-search-cancel-button]:hidden'
				onChange={(e) => {
					const next = e.target.value;
					setText(next);
					if (timer.current) clearTimeout(timer.current);
					timer.current = setTimeout(() => onSearch(next.trim()), delayMs);
				}}
				onKeyDown={(e) => {
					if (e.key === "Enter") apply(text);
					if (e.key === "Escape" && text) {
						setText("");
						apply("");
					}
				}}
			/>
			{text && (
				<button
					type='button'
					aria-label='Clear search'
					className='absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-700'
					onClick={() => {
						setText("");
						apply("");
					}}>
					<X className='h-4 w-4' />
				</button>
			)}
		</div>
	);
}
