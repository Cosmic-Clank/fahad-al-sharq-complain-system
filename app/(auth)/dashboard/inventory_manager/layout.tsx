import { ReactNode } from "react";
import { RoleLayout } from "../components/shell/RoleLayout";

export default function InventoryManagerLayout({ children }: { children: ReactNode }) {
	return <RoleLayout role='INVENTORY_MANAGER'>{children}</RoleLayout>;
}
