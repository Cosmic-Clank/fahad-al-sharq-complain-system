import React from "react";
import { withRole } from "@/lib/page-guard";
import EmployeeForm from "./components/EmployeeForm";

function NewEmployeePage() {
	return (
		<div className='flex items-center justify-center min-h-screen bg-gray-100 p-4'>
			<EmployeeForm />
		</div>
	);
}

export default withRole(["ADMIN"], NewEmployeePage);