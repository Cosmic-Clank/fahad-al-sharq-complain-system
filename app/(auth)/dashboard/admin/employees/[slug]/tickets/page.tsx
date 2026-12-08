import React from "react";
import prismaClient from "@/lib/prisma";
import TicketsSection from "./components/TicketsSection";
import { withRole } from "@/lib/page-guard";

async function page({ params }: { params: Promise<{ slug: string }> }) {
	const slug = (await params).slug;
	const userId = Number(slug);

	const [tickets, profile] = await Promise.all([
		prismaClient.airlineTicket.findMany({
			where: { userId },
			orderBy: [{ periodStartYear: { sort: "desc", nulls: "last" } }, { year: "desc" }],
			select: { id: true, year: true, periodStartYear: true, periodEndYear: true, destination: true, value: true, notes: true },
		}),
		prismaClient.employeeProfile.findUnique({ where: { userId }, select: { nationality: true } }),
	]);

	return <TicketsSection userId={userId} nationality={profile?.nationality ?? null} tickets={tickets} />;
}

export default withRole(["ADMIN", "HR_MANAGER"], page);