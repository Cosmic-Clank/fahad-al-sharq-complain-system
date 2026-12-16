import { ReactNode } from "react";
import { RoleLayout } from "../components/shell/RoleLayout";

export default function AdminLayout({ children }: { children: ReactNode }) {
	return <RoleLayout role='ADMIN'>{children}</RoleLayout>;
}
