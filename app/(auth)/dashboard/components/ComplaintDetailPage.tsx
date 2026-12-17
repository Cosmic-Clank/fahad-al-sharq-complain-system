import React from "react";
import { ArrowLeft, ClipboardList, Globe, Lock } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { NavLink } from "@/components/NavLink";
import { publicVideoUrl } from "@/lib/complaint-evidence";
import { notFound } from "next/navigation";
import prismaClient from "@/lib/prisma";
import ComplaintCard from "./ComplaintCard";
import { auth } from "@/auth";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { LINKED_BUILDING, linkedBuildingName } from "@/lib/building-link";
import { todayYmdDubai } from "@/lib/hr-dates";
import { requireRole } from "@/lib/authz";
import { UNIT_SELECT, unitRef } from "@/lib/inventory-units";
import { getEmployeeStock } from "@/lib/employee-stock-server";

interface ComplaintDetailPageProps {
	slug: string;
}

// The complaint page shared by the admin and technician routes: loads the complaint and hands it to ComplaintCard.
async function ComplaintDetailPage({ slug }: ComplaintDetailPageProps) {
	const complaintId = Number(slug);
	if (!Number.isInteger(complaintId)) notFound();
	const session = await auth();

	const complaint = await prismaClient.complaint.findUnique({
		where: {
			id: complaintId,
		},
		select: {
			id: true,
			assignedTo: {
				select: {
					fullName: true,
					role: true,
				},
			},
			customerName: true,
			customerPhone: true,
			buildingName: true,
			building: LINKED_BUILDING,
			apartmentNumber: true,
			convenientTime: true,
			description: true,
			isPrivate: true,
			imagePaths: true,
			videoPaths: true,

			createdAt: true,
			responses: {
				select: {
					id: true,
					response: true,
					createdAt: true, // When the response was made
					responder: {
						select: {
							fullName: true,
							role: true,
						},
					},
					imagePaths: true,
				},
				orderBy: { createdAt: "asc" },
			},
			workTimes: {
				select: {
					id: true,
					date: true, // Date of the work time entry
					startTime: true, // Start time of the work
					endTime: true, // End time of the work
					user: {
						select: {
							fullName: true,
							role: true,
						},
					},
					customerInitials: true,
					workerInitials: true,
					workerSignatureBase64: true,
					customerSignatureBase64: true,
				},
				// newest first: the card shows the current (latest) work session
				orderBy: [{ date: "desc" }, { id: "desc" }],
			},
			inventoryUsages: {
				select: {
					id: true,
					quantityUsed: true,
					notes: true,
					createdAt: true,
					inventory: {
						select: { itemName: true, itemCode: true, category: true, ...UNIT_SELECT },
					},
					employee: {
						select: { fullName: true },
					},
				},
				orderBy: { createdAt: "asc" },
			},
		},
	});

	if (!complaint) {
		notFound();
	}

	// Customer charge on private jobs: admins only (kept out of the main query so it never reaches employees)
	const chargeRow =
		complaint.isPrivate && (await requireRole(["ADMIN"]))
			? await prismaClient.complaint.findUnique({ where: { id: complaintId }, select: { chargedAmount: true, chargedVatRate: true, chargedVatAmount: true, chargedAt: true, chargedByName: true } })
			: null;

	// A technician's own stock, for logging materials used on this job (ComplaintInventoryForm)
	const technician = await requireRole(["EMPLOYEE"]);
	const myStock = technician ? await getEmployeeStock(technician.id) : [];

	const timeLabels = {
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

	// Serialize the data for the Client Component
	// Date objects must be converted to strings (e.g., ISO string)
	// JSON string imagePaths must be parsed into an array
	const { building, ...complaintFields } = complaint;
	const formattedComplaint = {
		...complaintFields,
		// The building's current name (the stored text only while the complaint is not linked to a building)
		buildingName: linkedBuildingName({ buildingName: complaint.buildingName, building }),
		currentUser: {
			fullName: session!.user!.name!,
			role: session!.user!.role ?? "",
		},
		id: String(complaint.id),
		isPrivate: complaint.isPrivate ?? false,
		createdAt: formatDubaiDateTime(complaint.createdAt),
		assignedTo: complaint.assignedTo,
		apartmentNumber: complaint.apartmentNumber,
		convenientTime: timeLabels[complaint.convenientTime],
		// IMPORTANT: Parse imagePaths if they are stored as JSON strings in the DB
		imagePaths: complaint.imagePaths.map((imagePath) => `https://koxptzqfmeasndsaecyo.supabase.co/storage/v1/object/public/complaint-images/${imagePath}`),
		videoPaths: complaint.videoPaths.map(publicVideoUrl),
		// Format responses to match ComplaintData type
		responses: complaint.responses.map((resp) => ({
			id: String(resp.id),
			response: resp.response,
			createdAt: resp.createdAt instanceof Date ? formatDubaiDateTime(resp.createdAt) : String(resp.createdAt),
			responder: {
				fullName: resp.responder.fullName,
				role: String(resp.responder.role),
			},
			imagePaths: resp.imagePaths.map((imagePath) => `https://koxptzqfmeasndsaecyo.supabase.co/storage/v1/object/public/complaint-images/${imagePath}`), // Ensure imagePaths is an array
		})),
		workTimes: complaint.workTimes.map((wt) => ({
			id: String(wt.id),
			date: wt.date instanceof Date ? todayYmdDubai(wt.date) : String(wt.date), // YYYY-MM-DD, Dubai calendar day
			startTime:
				wt.startTime instanceof Date
					? wt.startTime.toLocaleTimeString("en-US", {
							timeZone: "Asia/Dubai",
							hour12: true, // Set to false for 24-hour format
							hour: "2-digit",
							minute: "2-digit",
							second: "2-digit",
						})
					: String(wt.startTime), // Format time as HH:MM:SS
			endTime:
				wt.endTime instanceof Date
					? wt.endTime.toLocaleTimeString("en-US", {
							timeZone: "Asia/Dubai",
							hour12: true, // Set to false for 24-hour format
							hour: "2-digit",
							minute: "2-digit",
							second: "2-digit",
						})
					: String(wt.endTime), // Format time as HH:MM:SS
			user: {
				fullName: wt.user.fullName,
				role: wt.user.role,
			},
			customerInitials: wt.customerInitials,
			workerInitials: wt.workerInitials,
			workerSignatureBase64: wt.workerSignatureBase64,
			customerSignatureBase64: wt.customerSignatureBase64,
		}))[0],
		inventoryUsages: complaint.inventoryUsages.map((u) => ({
			id: String(u.id),
			quantityUsed: u.quantityUsed,
			notes: u.notes,
			createdAt: u.createdAt instanceof Date ? formatDubaiDateTime(u.createdAt) : String(u.createdAt),
			inventory: {
				itemName: u.inventory.itemName,
				itemCode: u.inventory.itemCode,
				category: u.inventory.category,
				unit: unitRef(u.inventory),
			},
			employee: { fullName: u.employee.fullName },
		})),
		currentUserId: Number(session!.user!.id),
		myStock,
		charge: chargeRow
			? { amount: chargeRow.chargedAmount, vatRate: chargeRow.chargedVatRate, vatAmount: chargeRow.chargedVatAmount, at: chargeRow.chargedAt ? formatDubaiDateTime(chargeRow.chargedAt) : null, by: chargeRow.chargedByName }
			: null,
	};

	// Back to the list the viewer came from (the sidebar group of a private job is the "Private Complaints" one)
	const listHref = `/dashboard/${session!.user!.role === "ADMIN" ? "admin" : "employee"}${formattedComplaint.isPrivate ? "/allIsPrivate" : ""}`;

	return (
		<div className='p-4 space-y-4'>
			<PageHeader
				icon={ClipboardList}
				title={`Complaint #${formattedComplaint.id}`}
				description={`Submitted ${formattedComplaint.createdAt}`}
				meta={
					<div className='flex flex-wrap items-center gap-3'>
						{formattedComplaint.isPrivate ? (
							<span className='inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-100 text-purple-800'>
								<Lock className='w-3 h-3' /> Private
							</span>
						) : (
							<span className='inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-100 text-blue-800'>
								<Globe className='w-3 h-3' /> Public
							</span>
						)}
						<NavLink href={listHref} className='inline-flex items-center gap-1 text-sm underline text-primary'>
							<ArrowLeft className='h-4 w-4' />
							Back to complaints
						</NavLink>
					</div>
				}
			/>
			<ComplaintCard complaint={formattedComplaint} />
		</div>
	);
}

export default ComplaintDetailPage;
