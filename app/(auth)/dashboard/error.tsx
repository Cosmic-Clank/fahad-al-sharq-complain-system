"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getCurrentLanguage, type Language } from "@/lib/language";
import { translateMessage } from "@/lib/messages-ar";

// Shown when a dashboard page throws while loading. The role layout and sidebar stay in place around it.
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
	// The language lives in the browser, so read it after mount (the server render is English)
	const [lang, setLang] = useState<Language>("en");
	useEffect(() => setLang(getCurrentLanguage()), []);
	useEffect(() => {
		console.error(error);
	}, [error]);

	return (
		<div className='p-4'>
			<Card className='p-8 text-center' role='alert'>
				<AlertTriangle className='h-12 w-12 text-gray-300 mx-auto mb-3' />
				<h2 className='text-lg font-semibold'>{translateMessage("Something went wrong", lang)}</h2>
				<p className='text-sm text-gray-500 mt-1'>{translateMessage("This page could not be loaded. Try again, and if it keeps failing, contact the administrator.", lang)}</p>
				<div className='mt-4 flex justify-center'>
					<Button onClick={() => reset()}>{translateMessage("Try again", lang)}</Button>
				</div>
			</Card>
		</div>
	);
}
