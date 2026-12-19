"use client";

// One skeleton for every dashboard `loading.tsx` whose folder holds pages of different shapes (a role's root, `employees/`,
// `hr/`, `inventory/`, ...). It reads the URL it is loading (`usePathname()` already shows the NEW path while the fallback is up)
// and draws the skeleton of that page type, so the screen that appears at the click looks like the page that follows.
//
// Which page has which shape is the table in `variantFor` below. A new page that is not listed gets the generic list skeleton:
// add a rule only when its shape differs (docs/ARCHITECTURE.md, "Loading states").
import { usePathname } from "next/navigation";
import { CardListPageSkeleton, DetailPageSkeleton, FormPageSkeleton, ListPageSkeleton, ProfilePageSkeleton, ToolPageSkeleton } from "./pages";

type Variant = React.ReactElement;

const ROLE_PATH = /^\/dashboard\/(admin|employee|hr_manager|inventory_manager)(\/.*)?$/;
const COMPLAINT_LIST = /^\/(all|pending|complete|incomplete)(IsPrivate)?$/;

/** The skeleton for a dashboard path. Exported so the rules can be read (and tried) in one place. */
export function variantFor(pathname: string): Variant {
	const m = ROLE_PATH.exec(pathname.replace(/\/+$/, ""));
	if (!m) return <ListPageSkeleton />;
	const role = m[1];
	const rel = m[2] ?? "";

	// Every role
	if (rel === "/notifications") return <CardListPageSkeleton pills={2} cards={5} />;
	if (/^\/complaint\/[^/]+$/.test(rel)) return <DetailPageSkeleton single rows={4} />;
	if ((rel === "" && (role === "admin" || role === "employee")) || COMPLAINT_LIST.test(rel)) {
		// The Private Complaints lists have one more sentence in their description
		return <ListPageSkeleton lines={rel.endsWith("IsPrivate") ? 2 : 1} filters={5} chipRow chips cols={8} rows={10} />;
	}
	if (/^\/employees\/\d+(\/.*)?$/.test(rel)) return <ProfilePageSkeleton />;
	if (rel === "/employees/create") return <FormPageSkeleton fields={6} />;
	// Inquiries: the senders (technician, inventory manager) have their own list and form
	if ((role === "employee" || role === "inventory_manager") && rel === "/inquiries") return <CardListPageSkeleton action cards={3} />;
	if ((role === "employee" || role === "inventory_manager") && rel === "/inquiries/new") return <FormPageSkeleton fields={3} />;

	// Admin only
	if (role === "admin") {
		if (rel === "/employees") return <ListPageSkeleton action filters={1} cols={4} />;
		if (rel === "/customers") return <ListPageSkeleton filters={0} cols={9} />;
		if (rel === "/buildings") return <ListPageSkeleton action actionBelow filters={0} cols={4} rows={10} />;
		if (rel === "/reports") return <ToolPageSkeleton />;
		if (rel === "/private-earnings") return <ListPageSkeleton lines={2} filters={2} tiles={3} cols={8} footer={false} />;
	}

	// Technician
	if (role === "employee") {
		if (rel === "/inventory") return <CardListPageSkeleton action filters={2} cards={4} />;
		if (rel === "/inventory/request") return <FormPageSkeleton fields={4} />;
		if (rel === "/my-inventory") return <ListPageSkeleton action filters={0} cols={5} footer={false} />;
		if (rel === "/returns") return <CardListPageSkeleton action cards={3} />;
		if (rel === "/returns/new") return <FormPageSkeleton fields={3} />;
		if (rel === "/leave" || rel === "/passport") return <CardListPageSkeleton cards={3} />;
		if (rel === "/reports") return <ToolPageSkeleton />;
		return <ListPageSkeleton />;
	}

	// HR pages live under /hr on the admin side and at the role's root for the HR manager
	const hr = role === "admin" ? (rel.startsWith("/hr") ? rel.slice(3) : null) : role === "hr_manager" ? rel : null;
	if (hr !== null) return hrVariant(hr);

	// Warehouse pages live under /inventory on the admin side and at the role's root for the inventory manager
	const inv = role === "admin" ? (rel.startsWith("/inventory") ? rel.slice(10) : null) : role === "inventory_manager" ? rel : null;
	if (inv !== null) return inventoryVariant(inv);

	return <ListPageSkeleton />;
}

function hrVariant(rel: string): Variant {
	if (rel === "/attendance") return <ListPageSkeleton filters={2} cols={9} rows={10} footer={false} />;
	if (rel === "/alerts") return <ListPageSkeleton meta filters={2} cols={6} footer={false} />;
	if (rel === "/leave") return <CardListPageSkeleton pills={4} cards={4} />;
	if (rel === "/leave-salary") return <ListPageSkeleton filters={2} cols={7} footer={false} />;
	if (rel === "/salary-summary") return <ListPageSkeleton lines={3} filters={1} cols={13} footer={false} />;
	if (rel === "/technician-report") return <ListPageSkeleton lines={2} filters={5} cols={5} rows={0} footer={false} />;
	if (rel === "/employees") return <ListPageSkeleton filters={1} cols={4} />;
	if (rel === "/inquiries") return <ListPageSkeleton filters={2} chips cols={7} footer={false} />;
	if (/^\/inquiries\/[^/]+$/.test(rel)) return <DetailPageSkeleton rows={3} />;
	return <ListPageSkeleton />;
}

function inventoryVariant(rel: string): Variant {
	if (rel === "") return <ListPageSkeleton action filters={3} cols={8} />;
	if (rel === "/groups") return <CardListPageSkeleton action cards={4} />;
	if (rel === "/low-stock") return <ListPageSkeleton filters={1} cols={6} footer={false} />;
	if (rel === "/new") return <FormPageSkeleton fields={7} />;
	if (/^\/item\/[^/]+$/.test(rel)) return <DetailPageSkeleton rows={5} />;
	if (rel === "/purchase-orders") return <ListPageSkeleton action filters={3} cols={6} />;
	if (rel === "/purchase-orders/new" || /^\/purchase-orders\/[^/]+\/edit$/.test(rel)) return <FormPageSkeleton fields={5} />;
	if (/^\/purchase-orders\/[^/]+$/.test(rel)) return <DetailPageSkeleton rows={4} />;
	if (rel === "/purchase-returns") return <ListPageSkeleton action filters={2} cols={6} footer={false} />;
	if (rel === "/requests" || rel === "/employees/requests") return <CardListPageSkeleton filters={2} cards={4} />;
	if (rel === "/restock-costs") return <ListPageSkeleton lines={2} filters={2} tiles={5} cols={8} footer={false} />;
	if (/^\/restock\/[^/]+$/.test(rel)) return <FormPageSkeleton fields={5} />;
	if (rel === "/returns") return <CardListPageSkeleton filters={0} cards={3} />;
	if (rel === "/returns/new") return <FormPageSkeleton fields={3} />;
	if (rel === "/suppliers" || rel === "/units") return <ListPageSkeleton action filters={0} cols={5} footer={false} />;
	if (rel === "/transactions") return <ListPageSkeleton filters={4} cols={8} />;
	if (rel === "/usage-report") return <ListPageSkeleton lines={2} filters={3} cols={5} footer={false} />;
	return <ListPageSkeleton />;
}

export default function RouteSkeleton() {
	return variantFor(usePathname());
}
