import Navbar from "./components/Navbar";
import ComplaintForm from "./components/ComplaintForm";
import prisma from "@/lib/prisma";
import { unstable_noStore as noStore } from "next/cache";

export default async function Home() {
	noStore();
	const buildingRecords = await prisma.buildings.findMany({
		where: { isActive: true }, // deactivated buildings are kept for history only
		orderBy: { buildingName: "asc" },
		select: { id: true, buildingName: true },
	});
	// The form shows the name and posts the id
	const buildings = buildingRecords.map((b) => ({ id: String(b.id), name: b.buildingName }));

	return (
		<div className='min-h-screen bg-gradient-to-l from-orange-50 via-orange-100 to-orange-50'>
			<Navbar />
			<ComplaintForm buildings={buildings} />
		</div>
	);
}
