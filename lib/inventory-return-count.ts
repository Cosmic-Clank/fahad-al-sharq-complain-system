// Server-only: how many technician returns are waiting for the warehouse (badge on the "Returns" sidebar item).
import prismaClient from "./prisma";

/** Pending returns, 0 on error (it is only a badge). */
export async function pendingReturnCount(): Promise<number> {
	try {
		return await prismaClient.inventoryReturn.count({ where: { status: "PENDING" } });
	} catch (error) {
		console.error("Failed to count pending returns:", error);
		return 0;
	}
}
