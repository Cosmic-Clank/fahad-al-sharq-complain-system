import React from "react";
import CustomDataTable from "./data-table";
import prismaClient from "@/lib/prisma";
import { auth } from "@/auth";
import { dubaiDateString } from "@/lib/dubai-time";
import { LINKED_BUILDING, linkedBuildingName } from "@/lib/building-link";
import { effectiveBuildingId, loadBuildingIndex } from "@/lib/building-link-server";
import { listEmirates } from "@/lib/buildings-server";

type StatusFilter = "Completed" | "Incomplete" | "In Progress";

async function ComplaintsTable({ role, status }: { role: "admin" | "employee"; status?: StatusFilter }) {
	const session = await auth();
	const [data, buildingIndex, emirates] = await Promise.all([prismaClient.complaint.findMany({
		where: {
			createdAt: {
				gte: new Date("2026-01-01"),
			},
		},
		select: {
			id: true,
			assignedTo: { select: { username: true } },
			customerName: true,
			customerEmail: true,
			customerPhone: true,
			buildingName: true,
			buildingId: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			convenientTime: true,
			description: true,
			isPrivate: true,
			createdAt: true,
			workTimes: {
				select: {
					id: true,
					date: true,
					startTime: true,
					endTime: true,
					user: {
						select: {
							fullName: true,
							role: true,
						},
					},
				},
				orderBy: [{ date: "asc" }, { id: "asc" }],
			},
		},
	}), loadBuildingIndex(), listEmirates()]);

	// newest first
	data.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

	const currentUser = {
		fullName: session!.user!.name!,
		role: session!.user!.role ?? "",
		username: session!.user!.username ?? "",
	};

	const timeLabels: Record<string, string> = {
		EIGHT_AM_TO_TEN_AM: "8am to 10am",
		TEN_AM_TO_TWELVE_PM: "10am to 12pm",
		TWELVE_PM_TO_TWO_PM: "12pm to 2pm",
		TWO_PM_TO_FOUR_PM: "2pm to 4pm",
		FOUR_PM_TO_SIX_PM: "4pm to 6pm",
		SIX_PM_TO_EIGHT_PM: "6pm to 8pm",
		EIGHT_PM_TO_TEN_PM: "8pm to 10pm",
		TEN_PM_TO_TWELVE_AM: "10pm to 12am",
		TWELVE_AM_TO_TWO_AM: "12am to 2am",
		TWO_AM_TO_FOUR_AM: "2am to 4am",
		FOUR_AM_TO_SIX_AM: "4am to 6am",
		SIX_AM_TO_EIGHT_AM: "6am to 8am",
	};

	const formattedData = data.map(({ building, ...item }) => {
		const latestWT = item.workTimes[item.workTimes.length - 1];
		const statusComputed = item.workTimes.length > 0 ? (latestWT.endTime ? "Completed" : "In Progress") : "Incomplete";

		return {
			...item,
			// The building's current name; the building filters match on its id (see lib/building-link-server.ts)
			buildingName: linkedBuildingName({ buildingName: item.buildingName, building }),
			buildingId: effectiveBuildingId(item, buildingIndex),
			id: String(item.id),
			customerEmail: item.customerEmail || "-",
			createdAt: dubaiDateString(item.createdAt),
			createdAtISO: item.createdAt.toISOString(),
			assignedTo: item.assignedTo ? item.assignedTo.username : null,
			convenientTime: timeLabels[String(item.convenientTime)] ?? String(item.convenientTime),
			status: statusComputed as StatusFilter,
			completedBy: item.workTimes.length > 0 ? latestWT.user.fullName : null,
			completedOn: item.workTimes.length > 0 ? dubaiDateString(latestWT.date) : null,
			isPrivate: item.isPrivate ?? false,
		};
	});

	// Put items assigned to current user on top
	formattedData.sort((a, b) => {
		const aMine = a.assignedTo === currentUser.username;
		const bMine = b.assignedTo === currentUser.username;
		if (aMine === bMine) return 0;
		return aMine ? -1 : 1;
	});

	// Apply status filter if provided
	const filtered = status ? formattedData.filter((row) => row.status === status) : formattedData;

	return <CustomDataTable data={filtered} role={role} currentUser={currentUser} emirates={emirates} />;
}

export default ComplaintsTable;
