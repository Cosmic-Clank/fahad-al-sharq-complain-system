"use client";

import { translateMessage } from "@/lib/messages-ar";
import React, { useState } from "react";
import { useNavRouter } from "@/lib/use-nav-router";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import PageHeader from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Pencil, Package, Banknote, MapPin, Building2, Barcode, Tag, FileText, Calendar, ArrowLeft, Plus, Globe, Trash2, FolderTree, Scale, ArrowRight } from "lucide-react";
import { AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { AsyncAlertDialog, AsyncAlertDialogAction } from "@/components/ui/async-alert-dialog";
import { toast } from "@/lib/notify";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updateInventoryItem, deleteInventoryItem } from "./inventory-actions";
import { Loading } from "@/components/ui/loading";
import Image from "next/image";
import { findUnit, formatQty, qtyStep, unitLabel, unitOptionLabel, type UnitInfo, type UnitRef } from "@/lib/inventory-units";
import { inventoryBasePath } from "@/lib/inventory-paths";
import { isLowStock } from "@/lib/low-stock-shared";
import type { GroupOption } from "@/lib/item-groups";
import { ItemGroupPicker } from "./GroupSelect";
import AdjustStockDialog from "./AdjustStockDialog";
import { formatYmd } from "@/lib/stock-adjustment";
import { signedQtyText, typeLabel, type TxnRequestLink } from "@/lib/inventory-transactions";
import TxnRequestLinkBlock from "./TxnRequestLinkBlock";
import { inventoryEditSchemaFor, INVENTORY_IMAGE_TYPES, INVENTORY_ITEM_MESSAGES, MAX_INVENTORY_IMAGE_BYTES } from "@/lib/inventory-item-schema";

interface InventoryItemData {
	id: string;
	itemName: string;
	itemCode: string;
	category: string;
	description: string;
	quantity: number;
	/** For printing quantities */
	unit: UnitRef;
	/** The unit's key for the edit form ("PIECES", "CUSTOM:7", …) */
	unitKey: string;
	/** Low-stock alert level; null = none */
	minQuantity: number | null;
	/** Item-group id as a string, "" = not in a group */
	groupId: string;
	/** Full path of the group, e.g. "Electrical › Cables" ("" = none) */
	groupPath: string;
	unitPrice: number | null;
	supplier: string;
	location: string;
	division: string;
	imageUrl: string | null;
	createdAt: string;
	updatedAt: string;
	transactions: {
		id: string;
		quantity: number;
		transactionType: string;
		notes: string;
		createdAt: string;
		/** Stock adjustments only (transactionType ADJUST; `quantity` is then the signed difference) */
		quantityBefore: number | null;
		quantityAfter: number | null;
		reason: string;
		/** Dubai day the count refers to, "YYYY-MM-DD" */
		adjustmentDate: string;
		recordedByName: string;
		/** A restock an admin voided (its stock was taken back) */
		voided: boolean;
		voidReason: string;
		/** Quantity first recorded, when an admin later corrected it */
		originalQuantity: number | null;
		/** "corrected <Dubai time> by <name>" when an admin changed the record, else "" */
		editedNote: string;
		/** The inventory request that caused this stock movement (approvals made after requests were linked); null = none / older */
		requestLink: TxnRequestLink | null;
	}[];
}

interface InventoryItemCardProps {
	item: InventoryItemData;
	role?: string;
	/** Every group, for the picker in the edit dialog */
	groups?: GroupOption[];
	/** The units the edit dialog offers: the active ones plus this item's own */
	units: UnitInfo[];
}

const InventoryItemCard: React.FC<InventoryItemCardProps> = ({ item, role = "inventory_manager", groups = [], units }) => {
	const router = useNavRouter();
	const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [newImage, setNewImage] = useState<File | null>(null);
	const [isAdjustOpen, setIsAdjustOpen] = useState(false);
	const adjustments = item.transactions.filter((txn) => txn.transactionType === "ADJUST");

	// Edit form state, rebuilt from the item each time the dialog opens, so it never edits stale values
	const formFromItem = () => ({
		itemName: item.itemName,
		itemCode: item.itemCode,
		category: item.category,
		description: item.description,
		unit: item.unitKey,
		unitPrice: item.unitPrice || "",
		supplier: item.supplier,
		location: item.location,
		division: item.division,
		minQuantity: item.minQuantity !== null ? String(item.minQuantity) : "",
		groupId: item.groupId,
	});
	const [editedItem, setEditedItem] = useState(formFromItem);

	const openEditDialog = () => {
		setEditedItem(formFromItem());
		setNewImage(null);
		setError(null);
		setIsEditDialogOpen(true);
	};

	const handleDelete = async () => {
		setIsLoading(true);
		try {
			const result = await deleteInventoryItem(Number(item.id));
			if (result.success) {
				toast.success(result.message);
				router.push(inventoryBasePath(role));
			} else {
				toast.error(result.message);
			}
		} catch {
			toast.error("Something went wrong. Please try again.");
		} finally {
			setIsLoading(false);
		}
	};

	const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0] ?? null;
		if (file && (!INVENTORY_IMAGE_TYPES.includes(file.type) || file.size > MAX_INVENTORY_IMAGE_BYTES)) {
			setError(translateMessage("Invalid file. Max size is 5MB, supported types are JPEG, PNG."));
			e.target.value = "";
			setNewImage(null);
			return;
		}
		setError(null);
		setNewImage(file);
	};

	const handleEditSubmit = async () => {
		// Every field is mandatory, same rules as the server, checked here first
		const check = inventoryEditSchemaFor(units).safeParse(editedItem);
		if (!check.success) {
			setError(translateMessage(check.error.errors[0].message));
			return;
		}
		if (!item.imageUrl && !newImage) {
			setError(translateMessage(INVENTORY_ITEM_MESSAGES.photoRequired));
			return;
		}

		setIsLoading(true);
		setError(null);

		const formData = new FormData();
		formData.append("id", item.id);
		formData.append("itemName", editedItem.itemName);
		formData.append("itemCode", editedItem.itemCode);
		formData.append("category", editedItem.category);
		formData.append("description", editedItem.description);
		formData.append("unit", editedItem.unit);
		formData.append("unitPrice", editedItem.unitPrice ? String(editedItem.unitPrice) : "");
		formData.append("supplier", editedItem.supplier);
		formData.append("location", editedItem.location);
		formData.append("division", editedItem.division);
		formData.append("minQuantity", editedItem.minQuantity.trim());
		formData.append("groupId", editedItem.groupId);
		if (newImage) formData.append("images", newImage);

		try {
			const result = await updateInventoryItem(formData);

			if (result.success) {
				setIsEditDialogOpen(false);
				setNewImage(null);
				router.refresh(); // Refresh the page to show updated data
			} else {
				setError(translateMessage(result.message));
			}
		} catch {
			setError("An unexpected error occurred. Please try again.");
		} finally {
			setIsLoading(false);
		}
	};

	return (
		<div className='p-4 space-y-4'>
			{/* Header strip: name as the page title, back link under it, actions on the right */}
			<PageHeader
				icon={Package}
				title={item.itemName}
				description={`Item ID: ${item.id}`}
				meta={
					<Button variant='outline' size='sm' onClick={() => router.back()} className='flex items-center gap-2'>
						<ArrowLeft size={16} />
						Back
					</Button>
				}
				action={
				<div className='flex flex-wrap items-center gap-2'>
					<Button variant='outline' onClick={() => router.push(`${inventoryBasePath(role)}/restock/${item.id}`)} className='flex items-center gap-2'>
						<Plus size={16} />
						Restock
					</Button>
					<Button variant='outline' onClick={() => setIsAdjustOpen(true)} className='flex items-center gap-2'>
						<Scale size={16} />
						Adjust stock
					</Button>
					<Button onClick={openEditDialog} className='flex items-center gap-2'>
						<Pencil size={16} />
						Edit Item
					</Button>
					{role === "admin" && (
						<AsyncAlertDialog>
							<AlertDialogTrigger asChild>
								<Button variant='destructive' className='flex items-center gap-2' disabled={isLoading}>
									<Trash2 size={16} />
									Delete
								</Button>
							</AlertDialogTrigger>
							<AlertDialogContent>
								<AlertDialogHeader>
									<AlertDialogTitle>Delete &quot;{item.itemName}&quot;?</AlertDialogTitle>
									<AlertDialogDescription>
										This permanently removes the item along with its transaction history, pending requests, employee stock records, and complaint usage logs. This cannot be undone.
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel>Cancel</AlertDialogCancel>
									<AsyncAlertDialogAction onClick={handleDelete} className='bg-red-600 hover:bg-red-700' disabled={isLoading}>
										{isLoading ? "Deleting..." : "Delete Item"}
									</AsyncAlertDialogAction>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AsyncAlertDialog>
					)}
				</div>
				}
			/>

			{/* Main Item Card */}
			<Card className='p-6'>
				<div className='grid grid-cols-1 md:grid-cols-2 gap-6'>
					{/* Left Column - Image */}
					<div>
						{item.imageUrl ? (
							<div className='w-full h-64 relative rounded-lg overflow-hidden border'>
								<Image src={item.imageUrl} alt={item.itemName} fill className='object-contain' />
							</div>
						) : (
							<div className='w-full h-64 bg-gray-100 rounded-lg flex items-center justify-center'>
								<Package size={64} className='text-gray-400' />
							</div>
						)}
					</div>

					{/* Right Column - Details */}
					<div className='space-y-4'>
						<div className='grid grid-cols-2 gap-4'>
							<div>
								<Label className='text-gray-500 text-xs'>Quantity</Label>
								<div className='flex items-center gap-2 mt-1'>
									<Package size={18} className='text-blue-600' />
									<span className='text-2xl font-semibold'>{formatQty(item.quantity, item.unit)}</span>
									{isLowStock(item.quantity, item.minQuantity) && <span className='rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800'>Low</span>}
								</div>
								<p className='text-xs text-gray-500 mt-1'>Minimum: {item.minQuantity !== null ? formatQty(item.minQuantity, item.unit) : "not set"}</p>
							</div>
							{item.unitPrice && (
								<div>
									<Label className='text-gray-500 text-xs'>Unit Price</Label>
									<div className='flex items-center gap-2 mt-1'>
										<Banknote size={18} className='text-green-600' />
										<span className='text-2xl font-semibold'>AED {item.unitPrice.toFixed(2)}</span>
									</div>
								</div>
							)}
						</div>

						<div className='space-y-2'>
							{item.itemCode && (
								<div className='flex items-center gap-2'>
									<Barcode size={16} className='text-gray-500' />
									<span className='text-sm'>
										<strong>Code:</strong> {item.itemCode}
									</span>
								</div>
							)}
							{item.category && (
								<div className='flex items-center gap-2'>
									<Tag size={16} className='text-gray-500' />
									<span className='text-sm'>
										<strong>Category:</strong> {item.category}
									</span>
								</div>
							)}
							<div className='flex items-center gap-2'>
								<FolderTree size={16} className='text-gray-500' />
								<span className='text-sm'>
									<strong>Group:</strong> {item.groupPath || <span className='text-gray-400'>Not in a group</span>}
								</span>
							</div>
							{item.supplier && (
								<div className='flex items-center gap-2'>
									<Building2 size={16} className='text-gray-500' />
									<span className='text-sm'>
										<strong>Supplier:</strong> {item.supplier}
									</span>
								</div>
							)}
							{item.location && (
								<div className='flex items-center gap-2'>
									<MapPin size={16} className='text-gray-500' />
									<span className='text-sm'>
										<strong>Location:</strong> {item.location}
									</span>
								</div>
							)}
							<div className='flex items-center gap-2'>
								<Globe size={16} className='text-gray-500' />
								<span className='text-sm'>
									<strong>Division:</strong> {item.division === "DUBAI" ? "Dubai" : item.division === "SHARJAH" ? "Sharjah" : item.division}
								</span>
							</div>
						</div>

						{item.description && (
							<div className='pt-4 border-t'>
								<Label className='text-gray-500 text-xs flex items-center gap-2'>
									<FileText size={14} />
									Description
								</Label>
								<p className='text-sm mt-2'>{item.description}</p>
							</div>
						)}

						<div className='pt-4 border-t text-xs text-gray-500 space-y-1'>
							<div className='flex items-center gap-2'>
								<Calendar size={12} />
								<span>Created: {item.createdAt}</span>
							</div>
							<div className='flex items-center gap-2'>
								<Calendar size={12} />
								<span>Last Updated: {item.updatedAt}</span>
							</div>
						</div>
					</div>
				</div>
			</Card>

			{/* Stock adjustments (counted quantity vs system quantity) */}
			<Card className='p-6'>
				<h2 className='text-xl font-semibold mb-1 flex items-center gap-2'>
					<Scale size={20} />
					Stock Adjustments
				</h2>
				<p className='text-sm text-gray-500 mb-4'>Corrections of the system quantity to the quantity actually counted.</p>
				{adjustments.length === 0 ? (
					<p className='text-gray-500 text-sm'>No stock adjustments recorded.</p>
				) : (
					<div className='space-y-3'>
						{adjustments.map((txn) => (
							<div key={txn.id} className='p-3 bg-gray-50 rounded-lg border'>
								<div className='flex flex-wrap items-center justify-between gap-2'>
									<div className='flex flex-wrap items-center gap-2 font-medium'>
										<span>{txn.quantityBefore !== null ? formatQty(txn.quantityBefore, item.unit) : "?"}</span>
										<ArrowRight size={14} className='text-gray-400' />
										<span>{txn.quantityAfter !== null ? formatQty(txn.quantityAfter, item.unit) : "?"}</span>
										<span className={txn.quantity < 0 ? "text-red-700" : "text-green-700"}>
											({txn.quantity > 0 ? "+" : txn.quantity < 0 ? "-" : ""}
											{formatQty(Math.abs(txn.quantity), item.unit)})
										</span>
									</div>
									<span className='text-xs text-gray-500'>Adjustment date: {txn.adjustmentDate ? formatYmd(txn.adjustmentDate) : "-"}</span>
								</div>
								<p className='text-sm mt-1'>
									<strong>Reason:</strong> {txn.reason || "-"}
								</p>
								<p className='text-xs text-gray-500 mt-1'>
									Recorded {txn.createdAt}
									{txn.recordedByName ? ` by ${txn.recordedByName}` : ""}
								</p>
							</div>
						))}
					</div>
				)}
			</Card>

			{/* Transaction History */}
			<Card className='p-6'>
				<h2 className='text-xl font-semibold mb-4'>Transaction History</h2>
				{item.transactions.length === 0 ? (
					<p className='text-gray-500 text-sm'>No transactions recorded.</p>
				) : (
					<div className='space-y-3'>
						{item.transactions.map((txn) => (
							<div key={txn.id} id={`txn-${txn.id}`} className={`flex items-center justify-between p-3 bg-gray-50 rounded-lg border target:ring-2 target:ring-blue-400 ${txn.voided ? "opacity-60" : ""}`}>
								<div className='flex items-center gap-3'>
									<Badge variant={txn.transactionType === "ADD" || txn.transactionType === "RETURN" ? "default" : txn.transactionType === "REMOVE" || txn.transactionType === "PURCHASE_RETURN" ? "destructive" : "secondary"}>{typeLabel(txn.transactionType)}</Badge>
									<div>
										<p className={`font-medium ${txn.voided ? "line-through" : ""}`}>
											{signedQtyText(txn.transactionType, txn.quantity, item.unit)}
										</p>
										{txn.transactionType === "ADJUST" && txn.quantityBefore !== null && txn.quantityAfter !== null && (
											<p className='text-sm text-gray-500'>
												{formatQty(txn.quantityBefore, item.unit)} → {formatQty(txn.quantityAfter, item.unit)}
												{txn.reason ? `: ${txn.reason}` : ""}
											</p>
										)}
										{txn.notes && <p className='text-sm text-gray-500'>{txn.notes}</p>}
									{txn.requestLink && <TxnRequestLinkBlock link={txn.requestLink} role={role} />}
										{txn.originalQuantity !== null && !txn.voided && <p className='text-xs text-amber-700'>Quantity corrected from {formatQty(txn.originalQuantity, item.unit)}</p>}
										{txn.editedNote && !txn.voided && <p className='text-xs text-amber-700'>Restock {txn.editedNote}</p>}
										{txn.voided && <p className='text-xs text-red-700'>Voided{txn.voidReason ? `: ${txn.voidReason}` : ""}</p>}
									</div>
								</div>
								<span className='text-xs text-gray-500'>{txn.createdAt}</span>
							</div>
						))}
					</div>
				)}
			</Card>

			<AdjustStockDialog item={{ id: Number(item.id), itemName: item.itemName, quantity: item.quantity, unit: item.unit }} open={isAdjustOpen} onOpenChange={setIsAdjustOpen} />

			{/* Edit Dialog */}
			<Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
				<DialogContent className='sm:max-w-lg max-h-[90vh] overflow-y-auto'>
					<DialogHeader>
						<DialogTitle>Edit Inventory Item</DialogTitle>
						<DialogDescription>Update the details of this inventory item. To change the quantity, use Adjust stock.</DialogDescription>
					</DialogHeader>

					<div className='space-y-3 py-2'>
						<div>
							<Label htmlFor='itemName'>
								Item Name <span className='text-red-500'>*</span>
							</Label>
							<Input id='itemName' value={editedItem.itemName} onChange={(e) => setEditedItem({ ...editedItem, itemName: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='itemCode'>
								Item Code <span className='text-red-500'>*</span>
							</Label>
							<Input id='itemCode' value={editedItem.itemCode} onChange={(e) => setEditedItem({ ...editedItem, itemCode: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='category'>
								Category <span className='text-red-500'>*</span>
							</Label>
							<Input id='category' value={editedItem.category} onChange={(e) => setEditedItem({ ...editedItem, category: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='groupId'>Item Group</Label>
							<ItemGroupPicker id='groupId' options={groups} value={editedItem.groupId} onChange={(value) => setEditedItem({ ...editedItem, groupId: value })} disabled={isLoading} />
							<p className='text-xs text-gray-500 mt-1'>Optional. Where this item sits in the group tree.</p>
						</div>

						<div>
							<Label htmlFor='description'>
								Description <span className='text-red-500'>*</span>
							</Label>
							<Textarea id='description' value={editedItem.description} onChange={(e) => setEditedItem({ ...editedItem, description: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='unit'>
								Unit <span className='text-red-500'>*</span>
							</Label>
							<Select value={editedItem.unit} onValueChange={(value) => setEditedItem({ ...editedItem, unit: value })} disabled={isLoading}>
								<SelectTrigger>
									<SelectValue placeholder='Select unit' />
								</SelectTrigger>
								<SelectContent>
									{units.map((option) => (
										<SelectItem key={option.key} value={option.key}>
											{unitOptionLabel(option)} ({option.label}){option.active ? "" : " (deactivated)"}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div>
							<Label>Quantity in stock</Label>
							<div className='flex flex-wrap items-center gap-3 rounded-md border bg-gray-50 px-3 py-2'>
								<span className='font-semibold'>{formatQty(item.quantity, item.unit)}</span>
								<Button
									type='button'
									variant='outline'
									size='sm'
									className='gap-1'
									disabled={isLoading}
									onClick={() => {
										setIsEditDialogOpen(false);
										setIsAdjustOpen(true);
									}}
								>
									<Scale size={14} />
									Adjust stock
								</Button>
							</div>
							<p className='text-xs text-gray-500 mt-1'>The quantity isn&apos;t edited here: an adjustment records the counted quantity, the reason and the date.</p>
						</div>

						<div>
							<Label htmlFor='minQuantity'>Minimum stock level ({unitLabel(findUnit(units, editedItem.unit))})</Label>
							<Input
								id='minQuantity'
								type='number'
								min='0'
								step={qtyStep(findUnit(units, editedItem.unit))}
								placeholder='No alert'
								value={editedItem.minQuantity}
								onChange={(e) => setEditedItem({ ...editedItem, minQuantity: e.target.value })}
								disabled={isLoading}
							/>
							<p className='text-xs text-gray-500 mt-1'>Notify when the quantity reaches or falls below this. Blank = no alert.</p>
						</div>

						<div>
							<Label htmlFor='unitPrice'>
								Unit Price (AED) <span className='text-red-500'>*</span>
							</Label>
							<Input id='unitPrice' type='number' step='0.01' value={editedItem.unitPrice} onChange={(e) => setEditedItem({ ...editedItem, unitPrice: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='supplier'>
								Supplier <span className='text-red-500'>*</span>
							</Label>
							<Input id='supplier' value={editedItem.supplier} onChange={(e) => setEditedItem({ ...editedItem, supplier: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='location'>
								Location <span className='text-red-500'>*</span>
							</Label>
							<Input id='location' value={editedItem.location} onChange={(e) => setEditedItem({ ...editedItem, location: e.target.value })} disabled={isLoading} />
						</div>

						<div>
							<Label htmlFor='division'>Division <span className='text-red-500'>*</span></Label>
							<Select value={editedItem.division} onValueChange={(value) => setEditedItem({ ...editedItem, division: value })} disabled={isLoading}>
								<SelectTrigger>
									<SelectValue placeholder='Select division' />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value='DUBAI'>Dubai</SelectItem>
									<SelectItem value='SHARJAH'>Sharjah</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div>
							<Label htmlFor='itemImage'>
								Item Photo <span className='text-red-500'>*</span>
							</Label>
							<Input id='itemImage' type='file' accept='image/jpeg,image/png' onChange={handleImageChange} disabled={isLoading} />
							<p className='text-xs text-gray-500 mt-1'>
								{newImage ? `New photo: ${newImage.name}` : item.imageUrl ? "Leave empty to keep the current photo." : "This item has no photo yet. Please add one."}
							</p>
						</div>

						{error && <p className='text-red-500 text-sm bg-red-50 border border-red-200 rounded p-3'>{error}</p>}
					</div>

					<DialogFooter>
						<Button variant='outline' onClick={() => setIsEditDialogOpen(false)} disabled={isLoading}>
							Cancel
						</Button>
						<Button onClick={handleEditSubmit} disabled={isLoading}>
							{isLoading ? (
								<>
									<Loading />
									Saving...
								</>
							) : (
								"Save Changes"
							)}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
};

export default InventoryItemCard;
