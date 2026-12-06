"use server";

import { z } from "zod";
import prismaClient from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/authz";
import { logActivity } from "@/lib/activity-log";
import { PO_MESSAGES, SUPPLIER_MESSAGES } from "@/lib/purchase-orders";

type Result = { success: boolean; message: string };

export interface SupplierRow {
	id: number;
	name: string;
	contactPerson: string | null;
	phone: string | null;
	email: string | null;
	address: string | null;
	trn: string | null;
	notes: string | null;
	isActive: boolean;
	/** Orders still waiting on this supplier (ordered / partly received) */
	openOrders: number;
	totalOrders: number;
}

export interface SupplierInput {
	name: string;
	contactPerson?: string;
	phone?: string;
	email?: string;
	address?: string;
	trn?: string;
	notes?: string;
}

function requireInventoryAccess() {
	return requireRole(["ADMIN", "INVENTORY_MANAGER"]);
}

const optionalText = (max: number) =>
	z
		.string()
		.trim()
		.max(max, `Must be at most ${max} characters long`)
		.optional()
		.transform((v) => (v ? v : null));

const supplierSchema = z.object({
	name: z.string({ required_error: SUPPLIER_MESSAGES.nameRequired }).trim().min(1, SUPPLIER_MESSAGES.nameRequired).max(120, "Must be at most 120 characters long"),
	contactPerson: optionalText(120),
	phone: optionalText(40),
	email: z
		.string()
		.trim()
		.max(120, "Must be at most 120 characters long")
		.optional()
		.refine((v) => !v || z.string().email().safeParse(v).success, SUPPLIER_MESSAGES.emailInvalid)
		.transform((v) => (v ? v : null)),
	address: optionalText(300),
	trn: optionalText(30),
	notes: optionalText(1000),
});

function revalidateSuppliers() {
	revalidatePath("/dashboard/admin/inventory/suppliers");
	revalidatePath("/dashboard/inventory_manager/suppliers");
	revalidatePath("/dashboard/admin/inventory/purchase-orders", "layout");
	revalidatePath("/dashboard/inventory_manager/purchase-orders", "layout");
}

async function nameTaken(name: string, exceptId?: number): Promise<boolean> {
	const existing = await prismaClient.supplier.findFirst({
		where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
		select: { id: true },
	});
	return !!existing;
}

/** Every supplier with how many orders they have, active ones first. */
export async function getSuppliers(): Promise<SupplierRow[]> {
	if (!(await requireInventoryAccess())) return [];
	const [suppliers, open] = await Promise.all([
		prismaClient.supplier.findMany({
			orderBy: [{ isActive: "desc" }, { name: "asc" }],
			include: { _count: { select: { purchaseOrders: true } } },
		}),
		prismaClient.purchaseOrder.groupBy({ by: ["supplierId"], where: { status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] } }, _count: { _all: true } }),
	]);
	const openBySupplier = new Map(open.map((o) => [o.supplierId, o._count._all]));
	return suppliers.map((s) => ({
		id: s.id,
		name: s.name,
		contactPerson: s.contactPerson,
		phone: s.phone,
		email: s.email,
		address: s.address,
		trn: s.trn,
		notes: s.notes,
		isActive: s.isActive,
		openOrders: openBySupplier.get(s.id) ?? 0,
		totalOrders: s._count.purchaseOrders,
	}));
}

/** Active suppliers for the purchase-order form (plus `includeId`, so an order keeps its current supplier). */
export async function getSupplierOptions(includeId?: number): Promise<{ id: number; name: string; isActive: boolean }[]> {
	if (!(await requireInventoryAccess())) return [];
	return prismaClient.supplier.findMany({
		where: includeId ? { OR: [{ isActive: true }, { id: includeId }] } : { isActive: true },
		orderBy: { name: "asc" },
		select: { id: true, name: true, isActive: true },
	});
}

export async function createSupplier(input: SupplierInput): Promise<Result & { id?: number }> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };

	const parsed = supplierSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	try {
		if (await nameTaken(d.name)) return { success: false, message: SUPPLIER_MESSAGES.nameTaken };
		const supplier = await prismaClient.supplier.create({ data: d, select: { id: true } });
		await logActivity({ actorId: actor.id, action: "SUPPLIER_CREATE", entityType: "Supplier", entityId: supplier.id, details: `${actor.name} added supplier "${d.name}"` });
		revalidateSuppliers();
		return { success: true, message: SUPPLIER_MESSAGES.created, id: supplier.id };
	} catch (error) {
		console.error("Error creating supplier:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

export async function updateSupplier(id: number, input: SupplierInput): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: SUPPLIER_MESSAGES.notFound };

	const parsed = supplierSchema.safeParse(input);
	if (!parsed.success) return { success: false, message: parsed.error.errors[0].message };
	const d = parsed.data;

	try {
		const existing = await prismaClient.supplier.findUnique({ where: { id }, select: { name: true } });
		if (!existing) return { success: false, message: SUPPLIER_MESSAGES.notFound };
		if (await nameTaken(d.name, id)) return { success: false, message: SUPPLIER_MESSAGES.nameTaken };
		await prismaClient.supplier.update({ where: { id }, data: d });
		await logActivity({
			actorId: actor.id,
			action: "SUPPLIER_UPDATE",
			entityType: "Supplier",
			entityId: id,
			details: `${actor.name} edited supplier "${d.name}"${existing.name !== d.name ? ` (was "${existing.name}")` : ""}`,
		});
		revalidateSuppliers();
		return { success: true, message: SUPPLIER_MESSAGES.updated };
	} catch (error) {
		console.error("Error updating supplier:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}

/** Suppliers are deactivated, never deleted, so old orders keep them. */
export async function setSupplierActive(id: number, isActive: boolean): Promise<Result> {
	const actor = await requireInventoryAccess();
	if (!actor) return { success: false, message: PO_MESSAGES.notAuthorized };
	if (!Number.isInteger(id) || id <= 0) return { success: false, message: SUPPLIER_MESSAGES.notFound };

	try {
		const supplier = await prismaClient.supplier.findUnique({ where: { id }, select: { name: true } });
		if (!supplier) return { success: false, message: SUPPLIER_MESSAGES.notFound };
		await prismaClient.supplier.update({ where: { id }, data: { isActive } });
		await logActivity({
			actorId: actor.id,
			action: isActive ? "SUPPLIER_REACTIVATE" : "SUPPLIER_DEACTIVATE",
			entityType: "Supplier",
			entityId: id,
			details: `${actor.name} ${isActive ? "reactivated" : "deactivated"} supplier "${supplier.name}"`,
		});
		revalidateSuppliers();
		return { success: true, message: isActive ? SUPPLIER_MESSAGES.reactivated : SUPPLIER_MESSAGES.deactivated };
	} catch (error) {
		console.error("Error changing supplier status:", error);
		return { success: false, message: PO_MESSAGES.failed };
	}
}
