import React from "react";
import { CalendarHeart } from "lucide-react";
import { todayYmdDubai } from "@/lib/hr-dates";
import { getLeaveRows } from "@/lib/hr-leave-server";
import PageHeader from "@/components/PageHeader";
import LeaveSection from "./LeaveSection";

/** All employees' leave: pending first, then recent decisions. Route access is enforced by the role layouts. */
export default async function LeaveRequestsView({ employeesBase }: { employeesBase: string }) {
	const [pending, recent] = await Promise.all([getLeaveRows({ status: "PENDING" }, 200), getLeaveRows({ status: { not: "PENDING" } }, 50)]);
	const today = todayYmdDubai();

	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={CalendarHeart} title='Leave Requests' description="Approve or reject leave. To record leave for someone who doesn't use the app, open their profile → Leave tab." />

			<section className='space-y-3'>
				<h2 className='text-lg font-semibold'>Waiting for approval ({pending.length})</h2>
				<LeaveSection rows={pending} employeesBase={employeesBase} today={today} emptyText='Nothing waiting for approval.' />
			</section>

			<section className='space-y-3'>
				<h2 className='text-lg font-semibold'>Recent decisions</h2>
				<LeaveSection rows={recent} employeesBase={employeesBase} today={today} emptyText='No decided leave yet.' />
			</section>
		</div>
	);
}
