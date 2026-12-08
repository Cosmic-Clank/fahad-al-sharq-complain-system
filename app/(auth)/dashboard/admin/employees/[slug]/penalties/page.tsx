import React from "react";
import prismaClient from "@/lib/prisma";
import PenaltiesSection from "./components/PenaltiesSection";
import { withRole } from "@/lib/page-guard";
import { dubaiDateString } from "@/lib/dubai-time";

async function page({ params }: { params: Promise<{ slug: string }> }) {
	const slug = (await params).slug;
	const userId = Number(slug);

	const [penalties, bonuses] = await Promise.all([
		prismaClient.penalty.findMany({
			where: { userId },
			orderBy: { createdAt: "desc" },
			include: { jointLetters: { select: { id: true, signedAt: true } } },
		}),
		prismaClient.bonus.findMany({
			where: { userId, kind: "BONUS" }, // incentives and overtime are managed in the Allowances tab
			orderBy: { createdAt: "desc" },
		}),
	]);

	return (
		<PenaltiesSection
			userId={userId}
			penalties={penalties.map((p) => ({
				id: p.id,
				type: p.type,
				amount: p.amount,
				details: p.details,
				note: p.note,
				decidedBy: p.decidedBy,
				effectiveMonth: p.effectiveMonth,
				isAutomatic: p.isAutomatic,
				letterFileUrl: p.letterFileUrl,
				jointLetters: p.jointLetters.map((l) => ({ id: l.id, signed: !!l.signedAt })),
				createdAt: dubaiDateString(p.createdAt),
			}))}
			bonuses={bonuses.map((b) => ({
				id: b.id,
				amount: b.amount,
				note: b.note,
				month: b.month,
				createdAt: dubaiDateString(b.createdAt),
			}))}
		/>
	);
}

export default withRole(["ADMIN", "HR_MANAGER"], page);