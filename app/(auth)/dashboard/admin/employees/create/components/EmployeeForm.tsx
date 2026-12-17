"use client";

import { toast } from "@/lib/notify";
import { UserPlus } from "lucide-react";
import PageHeader from "@/components/PageHeader";
import { zodResolver } from "@hookform/resolvers/zod";
import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";

import { createEmployee } from "../actions";
import { useNavRouter } from "@/lib/use-nav-router";
import { Loading } from "@/components/ui/loading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Define the Zod schema for employee creation
// Client-side copy of the server action's validation (keep the two in step)
const employeeFormSchema = z.object({
	fullName: z.string({ required_error: "Full name is required" }).min(2, { message: "Full name must be at least 2 characters long." }).max(100, { message: "Full name must be at most 100 characters long." }),
	username: z.string({ required_error: "Username is required" }),
	password: z.string({ required_error: "Password is required" }),
	role: z.enum(["EMPLOYEE", "INVENTORY_MANAGER", "HR_MANAGER"], { required_error: "Role is required" }),
	// .min(8, { message: "Password must be at least 8 characters long." })
	// .regex(/[a-z]/, { message: "Password must contain at least one lowercase letter." })
	// .regex(/[A-Z]/, { message: "Password must contain at least one uppercase letter." })
	// .regex(/[0-9]/, { message: "Password must contain at least one number." })
	// .regex(/[^a-zA-Z0-9]/, { message: "Password must contain at least one special character." }),
});

type EmployeeFormValues = z.infer<typeof employeeFormSchema>;

function EmployeeForm() {
	const router = useNavRouter();
	const [isSubmitting, setIsSubmitting] = useState(false);

	const form = useForm<EmployeeFormValues>({
		resolver: zodResolver(employeeFormSchema),
		defaultValues: {
			fullName: "",
			username: "",
			password: "",
			role: "EMPLOYEE",
		},
	});

	// Handle form submission
	const onSubmit = async (values: EmployeeFormValues) => {
		setIsSubmitting(true);

		const formData = new FormData();
		formData.append("fullName", values.fullName);
		formData.append("username", values.username);
		formData.append("password", values.password);
		formData.append("role", values.role);

		let leaving = false;
		try {
			const result = await createEmployee(formData); // Call the server action

			if (result.success) {
				leaving = true; // stay pending until the page changes, so the account cannot be created twice
				toast.success(result.message);
				form.reset(); // Reset form fields on success
				// Optional: Redirect after a short delay or show success and let user navigate
				setTimeout(() => {
					router.push("/dashboard/admin/employees"); // Redirect to the employees list page
				}, 2000);
			} else {
				toast.error(result.message || "An unknown error occurred.");
				// If the server action returns specific field errors, you could map them
				// back to react-hook-form fields like this:
				// if (result.errors) {
				//   for (const [field, message] of Object.entries(result.errors)) {
				//     form.setError(field as keyof EmployeeFormValues, { message: message as string });
				//   }
				// }
			}
		} catch (error) {
			console.error("Client-side error during form submission:", error);
			toast.error("An unexpected error occurred. Please try again.");
		} finally {
			if (!leaving) setIsSubmitting(false);
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='max-w-2xl mx-auto space-y-3 p-4'>
				<PageHeader icon={UserPlus} title='Create New Employee' description='Enter the details for the new employee account.' />

				{/* Full Name */}
				<FormField
					control={form.control}
					name='fullName'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Full Name</FormLabel>
							<FormControl>
								<Input placeholder='John Doe' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Username */}
				<FormField
					control={form.control}
					name='username'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Username</FormLabel>
							<FormControl>
								<Input placeholder='john' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Password */}
				<FormField
					control={form.control}
					name='password'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Password</FormLabel>
							<FormControl>
								<Input placeholder='••••••••' type='password' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Role */}
				<FormField
					control={form.control}
					name='role'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Role</FormLabel>
							<Select onValueChange={field.onChange} defaultValue={field.value} disabled={isSubmitting}>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder='Select a role' />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									<SelectItem value='EMPLOYEE'>Employee</SelectItem>
									<SelectItem value='INVENTORY_MANAGER'>Inventory Manager</SelectItem>
									<SelectItem value='HR_MANAGER'>HR Manager</SelectItem>
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>

				<Button type='submit' className='w-full hover:cursor-pointer' disabled={isSubmitting}>
					{isSubmitting ? (
						<>
							<Loading />
							Creating...
						</>
					) : (
						"Create Employee"
					)}
				</Button>
			</form>
		</Form>
	);
}

export default EmployeeForm;
