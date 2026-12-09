// Shown by the dashboard's loading.tsx files while a page's data is loading after a click.
import { Loading } from "@/components/ui/loading";

export default function PageLoading({ text = "Loading..." }: { text?: string }) {
	return (
		<div className='w-full h-full min-h-[50vh] flex items-center justify-center' role='status' aria-live='polite'>
			<Loading className='text-primary' text={text} />
		</div>
	);
}
