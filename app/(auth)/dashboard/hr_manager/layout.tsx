import { ReactNode } from "react";
import { RoleLayout } from "../components/shell/RoleLayout";

export default function HrManagerLayout({ children }: { children: ReactNode }) {
	return <RoleLayout role='HR_MANAGER'>{children}</RoleLayout>;
}
