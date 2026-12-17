"use client";

import PageHeader from "@/components/PageHeader";
import { PackagePlus } from "lucide-react";
import { translateMessage } from "@/lib/messages-ar";
import { zodResolver } from "@hookform/resolvers/zod";
import React, { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import Image from "next/image";
import { useNavRouter } from "@/lib/use-nav-router";
import { createInventoryItem } from "./inventory-actions";
import { Loading } from "@/components/ui/loading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { findUnit, qtyStep, unitOptionLabel, type UnitInfo } from "@/lib/inventory-units";
import { inventoryItemSchemaFor, INVENTORY_ITEM_MESSAGES } from "@/lib/inventory-item-schema";
import { inventoryBasePath } from "@/lib/inventory-paths";
import type { GroupOption } from "@/lib/item-groups";
import { ItemGroupPicker } from "./GroupSelect";

type InventoryFormValues = z.input<ReturnType<typeof inventoryItemSchemaFor>>;

function AddInventoryForm({ role = "inventory_manager", groups = [], units }: { role?: string; groups?: GroupOption[]; /** The units that can be picked (built-ins + active custom ones) */ units: UnitInfo[] }) {
	// Every field is mandatory, rules shared with the server action
	const inventoryFormSchema = React.useMemo(() => inventoryItemSchemaFor(units), [units]);
	const [images, setImages] = React.useState<File[]>([]);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const router = useNavRouter();

	const form = useForm<InventoryFormValues>({
		resolver: zodResolver(inventoryFormSchema),
		defaultValues: {
			itemName: "",
			itemCode: "",
			category: "",
			description: "",
			quantity: 0,
			unit: "PIECES",
			unitPrice: undefined,
			supplier: "",
			location: "",
			division: "DUBAI",
			minQuantity: undefined,
			groupId: "",
		},
	});

	const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		if (e.target.files) {
			const selectedFiles = Array.from(e.target.files);
			const maxImages = 1;
			const maxSize = 5 * 1024 * 1024;
			const allowedTypes = ["image/jpeg", "image/png", "image/jpg"];

			if (selectedFiles.length > maxImages) {
				setSubmitError(`You can upload a maximum of ${maxImages} image.`);
				e.target.value = "";
				return;
			}

			const invalidFiles = selectedFiles.filter((file) => file.size > maxSize || !allowedTypes.includes(file.type));
			if (invalidFiles.length > 0) {
				setSubmitError(`Some files are invalid: Max size is 5MB, supported types are ${allowedTypes.map((t) => t.split("/")[1]).join(", ")}.`);
				e.target.value = "";
				return;
			}
			setImages(selectedFiles);
			setSubmitError(null);
		}
	};

	const onSubmit = async (values: InventoryFormValues) => {
		if (images.length === 0) {
			setSubmitError(translateMessage(INVENTORY_ITEM_MESSAGES.photoRequired));
			return;
		}
		setIsSubmitting(true);
		setSubmitError(null);

		const formData = new FormData();
		formData.append("itemName", values.itemName);
		formData.append("itemCode", values.itemCode || "");
		formData.append("category", values.category || "");
		formData.append("description", values.description || "");
		formData.append("quantity", String(values.quantity));
		formData.append("unit", values.unit);
		formData.append("unitPrice", values.unitPrice === undefined || values.unitPrice === null ? "" : String(values.unitPrice));
		formData.append("supplier", values.supplier || "");
		formData.append("location", values.location || "");
		formData.append("division", values.division);
		formData.append("minQuantity", values.minQuantity === undefined || values.minQuantity === null ? "" : String(values.minQuantity));
		formData.append("groupId", values.groupId === undefined || values.groupId === null ? "" : String(values.groupId));

		images.forEach((file) => {
			formData.append("images", file);
		});

		let leaving = false;
		try {
			const res = await createInventoryItem(formData);

			if (res.success) {
				leaving = true; // stay pending until the page changes, so the item cannot be created twice
				router.push(inventoryBasePath(role));
			} else {
				setSubmitError(translateMessage(res.message || "Failed to create inventory item"));
			}
		} catch (err) {
			console.error("Error submitting form:", err);
			setSubmitError("An unexpected error occurred. Please try again.");
		} finally {
			if (!leaving) setIsSubmitting(false);
		}
	};

	return (
		<Form {...form}>
			<form onSubmit={form.handleSubmit(onSubmit)} className='max-w-2xl mx-auto space-y-3 p-4'>
				<PageHeader icon={PackagePlus} title='New Inventory Item' description='Fill out the form below to create a new item.' />

				{/* Item Name */}
				<FormField
					control={form.control}
					name='itemName'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Item Name <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input placeholder='Enter item name' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Item Code */}
				<FormField
					control={form.control}
					name='itemCode'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Item Code <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input placeholder='e.g., SKU-001' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Category */}
				<FormField
					control={form.control}
					name='category'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Category <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input placeholder='e.g., Tools, Materials, Parts' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Item group (optional) */}
				<FormField
					control={form.control}
					name='groupId'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Item Group</FormLabel>
							<ItemGroupPicker options={groups} value={String(field.value ?? "")} onChange={field.onChange} disabled={isSubmitting} />
							<p className='text-xs text-gray-500'>Optional. Where this item sits in the group tree, e.g. Electrical › Cables.</p>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Description */}
				<FormField
					control={form.control}
					name='description'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Description <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Textarea placeholder='Enter item description' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Unit */}
				<FormField
					control={form.control}
					name='unit'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Unit <span className='text-red-500'>*</span></FormLabel>
							<Select onValueChange={field.onChange} defaultValue={field.value} disabled={isSubmitting}>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder='Select unit' />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									{units.map((option) => (
										<SelectItem key={option.key} value={option.key}>
											{unitOptionLabel(option)} ({option.label})
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<p className='text-xs text-gray-500'>{findUnit(units, form.watch("unit"))?.decimals ? "This unit allows decimal quantities (e.g. 2.5)." : "This unit is counted in whole numbers."} Need another unit? Add it on the Units page.</p>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Quantity */}
				<FormField
					control={form.control}
					name='quantity'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Quantity <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input type='number' step={qtyStep(findUnit(units, form.watch("unit")))} placeholder='Enter quantity' {...field} value={(field.value as string | number | undefined) ?? ""} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Minimum stock level (optional) */}
				<FormField
					control={form.control}
					name='minQuantity'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Minimum stock level</FormLabel>
							<FormControl>
								<Input type='number' min='0' step={qtyStep(findUnit(units, form.watch("unit")))} placeholder='Optional, e.g. 5' {...field} value={(field.value as string | number | undefined) ?? ""} disabled={isSubmitting} />
							</FormControl>
							<p className='text-xs text-gray-500'>You get a notification when the quantity reaches or falls below this. Leave blank for no alert.</p>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Unit Price */}
				<FormField
					control={form.control}
					name='unitPrice'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Unit Price (AED) <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input type='number' placeholder='Enter unit price' step='0.01' {...field} value={(field.value as string | number | undefined) ?? ""} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Supplier */}
				<FormField
					control={form.control}
					name='supplier'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Supplier <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input placeholder='Enter supplier name' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Location */}
				<FormField
					control={form.control}
					name='location'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Location <span className='text-red-500'>*</span></FormLabel>
							<FormControl>
								<Input placeholder='e.g., Warehouse A, Shelf 3' {...field} disabled={isSubmitting} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Division */}
				<FormField
					control={form.control}
					name='division'
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'>
							<FormLabel>Division <span className='text-red-500'>*</span></FormLabel>
							<Select onValueChange={field.onChange} defaultValue={field.value} disabled={isSubmitting}>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder='Select division' />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									<SelectItem value='DUBAI'>Dubai</SelectItem>
									<SelectItem value='SHARJAH'>Sharjah</SelectItem>
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Image Upload */}
				<div className='p-6 bg-white rounded-sm border-l-4 border-gray-300'>
					<Label className='block text-sm font-medium text-gray-700 mb-2'>Item Photo <span className='text-red-500'>*</span></Label>
					<Input
						accept='image/*'
						type='file'
						name='images'
						onChange={(e) => {
							if (e.target.files && e.target.files.length > 1) {
								setSubmitError("You can upload a maximum of 1 image.");
								e.target.value = "";
								return;
							}
							handleFileChange(e);
						}}
						className='w-full'
						disabled={isSubmitting}
					/>
					{images.length > 0 && (
						<div className='mt-4'>
							<p className='text-sm text-gray-500 mb-2'>Selected: {images[0].name}</p>
							<div className='w-32 h-32 border rounded overflow-hidden flex items-center justify-center bg-gray-100'>
								<Image width={150} height={150} src={URL.createObjectURL(images[0])} alt={images[0].name} className='object-cover w-full h-full' onLoad={(e) => URL.revokeObjectURL((e.currentTarget as HTMLImageElement).src)} />
							</div>
						</div>
					)}
					{images.length === 0 && <p className='text-sm text-gray-500 mt-2'>No file selected</p>}
				</div>

				{submitError && <p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3'>{submitError}</p>}

				<Button type='submit' className='w-full hover:cursor-pointer' disabled={isSubmitting}>
					{isSubmitting ? (
						<>
							<Loading />
							Creating...
						</>
					) : (
						"Create New Item"
					)}
				</Button>
			</form>
		</Form>
	);
}

export default AddInventoryForm;
