import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The header strip every dashboard page starts with (see "UI standard" in docs/ARCHITECTURE.md).
 * Works in server and client components. It has no width of its own: put it inside the page wrapper
 * (`p-4 space-y-4`) or, on a form page, inside the narrow form container.
 *
 *   <PageHeader icon={Truck} title='Suppliers' description='The companies you buy stock from.'
 *     action={<Button className='gap-2'><Plus className='h-4 w-4' />Add Supplier</Button>} />
 *
 * - `title` is the page's only `h1`.
 * - `description` is the one line saying what the page is (links inside it: `underline text-primary`).
 * - `action` is the ONE primary action, shown on the right (wraps under the text on a phone).
 * - `meta` is optional extra content under the description (badges, a back link), for detail pages.
 */
export default function PageHeader({
	icon: Icon,
	title,
	description,
	action,
	meta,
	className,
}: {
	icon: LucideIcon;
	title: ReactNode;
	description?: ReactNode;
	action?: ReactNode;
	meta?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("p-6 bg-white rounded-sm border-t-4 border-primary", action && "flex flex-wrap items-center justify-between gap-3", className)}>
			<div className='min-w-0'>
				<div className='flex items-center gap-2'>
					<Icon className='h-6 w-6 shrink-0 text-primary' />
					<h1 className='text-3xl font-bold'>{title}</h1>
				</div>
				{description && <p className='text-gray-600 mt-1'>{description}</p>}
				{meta && <div className='mt-2'>{meta}</div>}
			</div>
			{action}
		</div>
	);
}
