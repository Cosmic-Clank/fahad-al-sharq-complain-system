import NotificationBell from "@/app/(auth)/dashboard/components/NotificationBell";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

/** Up to two initials from the user's name ("Fahad Al Sharq" gives "FA"). */
function initials(name: string): string {
	const letters = name
		.trim()
		.split(/\s+/)
		.map((w) => w.charAt(0))
		.join("");
	return letters.slice(0, 2).toUpperCase() || "?";
}

export function AppHeader({ name, title, base }: { name: string; title: string; base: string }) {
	return (
		<header className='flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)'>
			<div className='flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6'>
				<SidebarTrigger className='-ml-1' />
				<Separator orientation='vertical' className='mx-2 data-[orientation=vertical]:h-4' />
				{/* not an h1: each page's PageHeader title is the page's one h1 */}
				<p className='text-base font-medium'>{title}</p>
				<div className='ml-auto flex items-center gap-2'>
					<NotificationBell base={base} />
					<Avatar>
						<AvatarFallback className='bg-primary/10 text-primary text-sm font-medium' translate='no' aria-hidden='true'>
							{initials(name)}
						</AvatarFallback>
					</Avatar>
					{name}
				</div>
			</div>
		</header>
	);
}
