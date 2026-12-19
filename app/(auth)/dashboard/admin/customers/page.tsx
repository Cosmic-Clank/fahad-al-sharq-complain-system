import React, { Suspense } from "react";
import prismaClient from "@/lib/prisma";
import { Users } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import CustomersTable from "./components/CustomersTable";
import { withRole } from "@/lib/page-guard";
import { formatDubaiDateTime } from "@/lib/dubai-time";
import { LoadingStatus, TableSkeleton } from "@/components/skeletons/parts";

function page() {
	// The strip shows at once; the grouping query (the slow part) streams the table in below it
	return (
		<div className='p-4 space-y-4'>
			<PageHeader icon={Users} title='Customers' description='One row per building and apartment, with the contact details from its latest complaint. Red cells mark 2 or more complaints this month.' />
			<Suspense
				fallback={
					<LoadingStatus>
						<TableSkeleton rows={8} cols={9} />
					</LoadingStatus>
				}>
				<CustomersBody />
			</Suspense>
		</div>
	);
}

async function CustomersBody() {
	type RawDataRow = {
		buildingName: string;
		apartmentNumber: string;
		complaintCount: number | bigint;
		latestComplaintAt: Date | string;
		customerNames: string[];
		customerEmails: string[];
		customerPhones: string[];
		customerAddresses: string[];
		thisMonthCount: number | bigint; // NEW
	};

	// One row per building + apartment. The building is the complaint's linked building (shown by its CURRENT name); a complaint
	// not linked yet counts under the building whose current name is exactly its text (only if one building has that name),
	// else under its own text; the same "effective building" rule as lib/building-link-server.ts (a private complaint's typed
	// building name is never matched to a building: it is the outside customer's own building).
	const rawData = await prismaClient.$queryRaw<RawDataRow[]>`
    WITH unique_names AS (
      SELECT "buildingName", MIN(id) AS id FROM "Buildings" GROUP BY "buildingName" HAVING COUNT(*) = 1
    ),
    c AS (
      SELECT cm.*, COALESCE(cm."buildingId", un.id) AS "effBuildingId"
      FROM "Complaint" cm
      LEFT JOIN unique_names un ON cm."buildingId" IS NULL AND cm."isPrivate" IS NOT TRUE AND un."buildingName" = cm."buildingName"
    )
    SELECT
      MAX(COALESCE(b."buildingName", c."buildingName")) AS "buildingName",
      c."apartmentNumber",
      COUNT(*) AS "complaintCount",
      MAX("createdAt") AS "latestComplaintAt",
      ARRAY_AGG("customerName"  ORDER BY "createdAt" DESC) AS "customerNames",
      ARRAY_AGG("customerEmail" ORDER BY "createdAt" DESC) AS "customerEmails",
      ARRAY_AGG("customerPhone" ORDER BY "createdAt" DESC) AS "customerPhones",
      ARRAY_AGG("customerAddress" ORDER BY "createdAt" DESC) AS "customerAddresses",
      COUNT(*) FILTER (
        WHERE "createdAt" + INTERVAL '4 hours' >= date_trunc('month', now() AT TIME ZONE 'Asia/Dubai')
          AND "createdAt" + INTERVAL '4 hours' <  (date_trunc('month', now() AT TIME ZONE 'Asia/Dubai') + INTERVAL '1 month')
      ) AS "thisMonthCount"  -- NEW
    FROM c
    LEFT JOIN "Buildings" b ON b.id = c."effBuildingId"
    GROUP BY c."effBuildingId", CASE WHEN c."effBuildingId" IS NULL THEN c."buildingName" END, c."apartmentNumber"
    ORDER BY "latestComplaintAt" DESC;
  `;

	// Convert BigInt and other unsupported types
	const data = rawData.map((row, i) => ({
		key: String(i),
		buildingName: row.buildingName,
		apartmentNumber: row.apartmentNumber,
		complaintCount: typeof row.complaintCount === "bigint" ? Number(row.complaintCount) : row.complaintCount,
		thisMonthCount: typeof row.thisMonthCount === "bigint" ? Number(row.thisMonthCount) : row.thisMonthCount, // NEW
		customerName: row.customerNames[0],
		customerEmail: row.customerEmails[0],
		customerPhone: row.customerPhones[0],
		customerAddress: row.customerAddresses[0],
		latestComplaintAt: row.latestComplaintAt instanceof Date ? row.latestComplaintAt.toISOString() : row.latestComplaintAt,
		latestComplaintAtText: formatDubaiDateTime(new Date(row.latestComplaintAt)),
	}));

	return <CustomersTable data={data} />;
}

export default withRole(["ADMIN"], page);