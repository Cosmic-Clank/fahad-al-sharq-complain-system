import React from "react";
import { withRole } from "@/lib/page-guard";
import EmployeeForm from "./components/EmployeeForm";

function NewEmployeePage() {
	return <EmployeeForm />;
}

export default withRole(["ADMIN"], NewEmployeePage);
