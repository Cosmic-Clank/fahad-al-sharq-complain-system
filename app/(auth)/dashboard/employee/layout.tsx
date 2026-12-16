import { ReactNode } from "react";
import { RoleLayout } from "../components/shell/RoleLayout";

export default function EmployeeLayout({ children }: { children: ReactNode }) {
	return <RoleLayout role='EMPLOYEE'>{children}</RoleLayout>;
}
