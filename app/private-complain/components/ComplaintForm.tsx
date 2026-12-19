"use client";
import { translateMessage } from "@/lib/messages-ar";
import { zodResolver } from "@hookform/resolvers/zod";
import React from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRouter } from "next/navigation";
import { formSchema } from "@/lib/constants";
import ComplaintEvidenceUpload from "@/components/ComplaintEvidenceUpload";
import { uploadComplaintVideo, VideoUploadError } from "@/lib/upload-complaint-video";

// Client-side copy of the validation in app/api/complaints/route.ts (keep the two in step).
// Private jobs are for outside customers whose buildings are not in the company's list: the building is typed, optional, never picked.
const privateFormSchema = formSchema.omit({ buildingId: true }).extend({
	buildingName: z.string().trim().max(200, { message: "Building name must be at most 200 characters long" }).optional(),
});
type PrivateFormValues = z.infer<typeof privateFormSchema>;

const problemCategories = {
	"HVAC": ["HVAC UNIT NOT COOLING", "HVAC UNIT NOT WORKING", "HVAC UNIT in is producing excessive noise", "WATER LEAKAGE FROM HVAC UNIT", "HVAC UNIT SHUTTING DOWN AUTOMATICALLY", "Unusual smell coming from HVAC unit", "HVAC DUCT ISSUES", "Thermostat issues or not responding", "High energy bills or inefficiency", "Ice buildup is occurring on the HVAC unit", "The HVAC unit is over-cooling"],
	"Electric Work": ["Change electric socket", "Change light switch", "Fix short circuit", "Rewire point / cable replacement", "Loose connection repair", "Add new power point", "Replace damaged wire", "Light fitting installation", "Emergency light repair", "Water heater electrical repair", "AC electrical connection"],
	"Plumbing Work": ["Leaks & Repairs", "Fix water leakage", "Pipe repair / replacement", "Joint sealing", "Hidden leak detection", "Ceiling water leakage fix", "Toilet blockage removal", "Kitchen sink blockage", "Floor drain cleaning", "Main line flushing", "Toilet flushing problem", "Replace flush valve", "Fix running toilet", "Toilet seat replacement", "Install new WC", "Water heater repair", "Heater replacement", "Thermostat change", "Safety valve replacement", "Water tank cleaning", "Tank float valve repair", "Booster pump repair", "Pressure issue fixing"],
	"Civil Work": ["Plaster damage fixing", "Hole filling in wall", "Tile replacement", "Broken tile fixing", "Grout repair", "Marble / granite fixing", "Floor leveling", "Door alignment fixing", "Hinge replacement", "Lock fitting", "Window glass replacement", "Sealant fixing", "Roof leakage treatment", "Bathroom waterproofing", "Balcony leakage fix", "Expansion joint sealing"],
	"Lift Work": ["Lift installation", "Lift repair", "Lift maintenance", "Lift breakdown service", "Lift motor repair", "Lift control panel repair", "Lift door repair", "Lift safety inspection", "Lift modernization / upgrade"],
	"Gate & Garage Work": ["Gate installation", "Gate repair", "Automatic gate work", "Gate motor installation & repair", "Gate alignment & adjustment", "Gate lock / access control", "Gate lock / motor fixing", "Automatic gate / garage door work", "Garage door installation", "Garage door repair", "Automatic garage door work", "Garage door motor repair"],
	"CCTV Work": ["CCTV camera installation", "CCTV camera replacement", "CCTV camera relocation", "DVR/NVR installation", "DVR/NVR replacement or upgrade", "CCTV system configuration & setup", "Camera angle adjustment & focusing", "Network cable (LAN) pulling & termination", "Power supply installation for cameras", "CCTV troubleshooting (no image / blurry / offline)", "Hard disk installation or replacement (for recording)", "CCTV system maintenance & inspection", "Remote viewing setup (mobile / PC)", "IP camera configuration", "Analog to IP system upgrade"],
	"Carpenter Work": ["Wooden door installation", "Door repair & adjustment", "Wooden cabinet installation", "Cabinet repair (hinges, sliders, alignment)", "Furniture assembly", "Furniture repair", "Wardrobe installation", "Shelves installation", "Wooden partitions installation", "Skirting installation", "Wooden flooring installation & repair", "Gypsum/wood ceiling framing", "Window frame installation & repair", "Lock & handle installation (wooden doors)", "General wood maintenance"],
	"Computer Maintenance": ["Desktop computer troubleshooting", "Laptop troubleshooting", "Operating system installation (Windows / macOS / Linux)", "OS formatting & reinstallation", "Software installation & updates", "Virus & malware removal", "Hardware diagnosis", "RAM installation or replacement", "Hard disk / SSD installation or upgrade", "Power supply replacement", "Motherboard diagnosis", "Screen replacement (laptop)", "Keyboard replacement (laptop / desktop)", "Fan & cooling system cleaning", "Overheating issue fixing", "Data backup & recovery", "Network & internet configuration", "Printer installation & troubleshooting", "Driver installation & updates", "General computer preventive maintenance"],
};

function ComplaintForm() {
	const [images, setImages] = React.useState<File[]>([]);
	const [video, setVideo] = React.useState<File | null>(null);
	const [videoProgress, setVideoProgress] = React.useState<number | null>(null);
	const [isSubmitting, setIsSubmitting] = React.useState(false);
	const [submitError, setSubmitError] = React.useState<string | null>(null);
	const [selectedCategory, setSelectedCategory] = React.useState<string | null>(null);
	const [selectedProblem, setSelectedProblem] = React.useState<string | null>(null);
	const router = useRouter();

	const form = useForm<PrivateFormValues>({
		resolver: zodResolver(privateFormSchema),
		defaultValues: {
			fullname: "",
			email: "",
			phoneNumber: "",
			address: "",
			buildingName: "",
			apartmentNumber: "",
			convenientTime: "EIGHT_AM_TO_TEN_AM", // Default value for convenient time
			description: "",
		},
	});

	const onSubmit = async (values: PrivateFormValues) => {
		setSubmitError(null); // Clear previous errors

		// Private complaints: building, photos and video are all optional
		// Same rules as /api/complaints, checked before the (slow) video upload so nobody uploads only to be rejected
		const problemText = (selectedProblem ? `${selectedProblem}
${values.description ?? ""}` : values.description ?? "").trim();
		if (problemText.length < 10) {
			setSubmitError(translateMessage("Please choose the problem or describe it (at least 10 characters)."));
			return;
		}
		if (problemText.length > 500) {
			setSubmitError(translateMessage("Description must be at most 500 characters long"));
			return;
		}

		setIsSubmitting(true);
		let leaving = false;
		try {
			// Upload the video (if any) straight to storage first (too large for the API request body)
			let videoPath: string | null = null;
			if (video) {
				setVideoProgress(0);
				videoPath = await uploadComplaintVideo(video, { isPrivate: true, buildingName: values.buildingName ?? "", phoneNumber: values.phoneNumber, apartmentNumber: values.apartmentNumber }, setVideoProgress);
			}

			const formData = new FormData();
			formData.append("fullname", values.fullname);
			formData.append("email", values.email || ""); // Handle optional email
			formData.append("phoneNumber", values.phoneNumber);
			formData.append("address", values.address);
			formData.append("buildingName", values.buildingName ?? "");
			formData.append("apartmentNumber", values.apartmentNumber);
			formData.append("convenientTime", values.convenientTime);
			formData.append("isPrivate", "true");

			// Concatenate selected problem with description text
			const fullDescription = selectedProblem ? `${selectedProblem}\n${values.description}` : values.description;
			formData.append("description", fullDescription || "");

			images.forEach((file) => formData.append("images", file));
			if (videoPath) formData.append("videoPath", videoPath);

			const res = await fetch("/api/complaints", { method: "POST", body: formData });
			const data = await res.json();
			if (!res.ok) {
				setSubmitError(translateMessage(data.message || "Something went wrong"));
				return;
			}
			form.reset();
			setImages([]);
			setVideo(null);
			leaving = true; // stay pending until the page changes, so the complaint cannot be sent twice
			router.push("/private-complain/success"); // Redirect to a success page
		} catch (err) {
			console.error("Error submitting complaint:", err);
			setSubmitError(translateMessage(err instanceof VideoUploadError ? err.message : "Failed to submit complaint. Please try again."));
		} finally {
			if (!leaving) setIsSubmitting(false);
			setVideoProgress(null);
		}
	};

	return (
		<Form {...form}>
			{/* The form's onSubmit handler orchestrates client-side validation
                and then calls the Server Action */}
			<form onSubmit={form.handleSubmit(onSubmit)} className='max-w-2xl mx-auto space-y-3 p-4'>
				<div className='p-6 bg-white rounded-sm border-t-4 border-orange-500 '>
					<h2 className='text-2xl font-bold mb-4'>Private Complaint Form</h2>
					<p className='text-gray-600 mb-4'>Please fill out the form below to submit your complaint.</p>
				</div>
				{/* Full Name */}
				<FormField
					control={form.control}
					name='fullname' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Full Name</FormLabel>
							<FormControl>
								<Input placeholder='Enter your full name' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Email */}
				<FormField
					control={form.control}
					name='email' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Email (optional)</FormLabel>
							<FormControl>
								<Input placeholder='Enter your email' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>

				{/* Phone Number */}
				<FormField
					control={form.control}
					name='phoneNumber' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Phone Number</FormLabel>
							<FormControl>
								<Input placeholder='Enter your phone number, eg. 05XXXXXXXX' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Address */}
				<FormField
					control={form.control}
					name='address' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Address</FormLabel>
							<FormControl>
								<Input placeholder='Enter your address' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Building Name */}
				<FormField
					control={form.control}
					name='buildingName' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>
								Building Name <span className='text-gray-400 font-normal'>(optional)</span>
							</FormLabel>
							<FormControl>
								<Input placeholder='Enter your building name' maxLength={200} autoComplete='off' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Apartment Number */}
				<FormField
					control={form.control}
					name='apartmentNumber' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Apartment Number</FormLabel>
							<FormControl>
								<Input placeholder='Enter your apartment number' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Convenient Time */}
				<FormField
					control={form.control}
					name='convenientTime' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Convenient Time</FormLabel>

							<Select onValueChange={field.onChange} defaultValue={field.value}>
								<FormControl>
									<SelectTrigger>
										<SelectValue placeholder='Select a convenient time' />
									</SelectTrigger>
								</FormControl>
								<SelectContent>
									<SelectGroup>
										<SelectItem value='EIGHT_AM_TO_TEN_AM'>8 AM to 10 AM</SelectItem>
										<SelectItem value='TEN_AM_TO_TWELVE_PM'>10 AM to 12 PM</SelectItem>
										<SelectItem value='TWELVE_PM_TO_TWO_PM'>12 PM to 2 PM</SelectItem>
										<SelectItem value='TWO_PM_TO_FOUR_PM'>2 PM to 4 PM</SelectItem>
										<SelectItem value='FOUR_PM_TO_SIX_PM'>4 PM to 6 PM</SelectItem>
										<SelectItem value='SIX_PM_TO_EIGHT_PM'>6 PM to 8 PM</SelectItem>
										<SelectItem value='EIGHT_PM_TO_TEN_PM'>8 PM to 10 PM</SelectItem>
										<SelectItem value='TEN_PM_TO_TWELVE_AM'>10 PM to 12 AM</SelectItem>
										<SelectItem value='TWELVE_AM_TO_TWO_AM'>12 AM to 2 AM</SelectItem>
										<SelectItem value='TWO_AM_TO_FOUR_AM'>2 AM to 4 AM</SelectItem>
										<SelectItem value='FOUR_AM_TO_SIX_AM'>4 AM to 6 AM</SelectItem>
										<SelectItem value='SIX_AM_TO_EIGHT_AM'>6 AM to 8 AM</SelectItem>
									</SelectGroup>
								</SelectContent>
							</Select>
							<FormMessage />
						</FormItem>
					)}
				/>
				{/* Description */}
				<FormField
					control={form.control}
					name='description' // This name must match the schema and formData key
					render={({ field }) => (
						<FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-orange-500'>
							<FormLabel>Problem Description</FormLabel>

							{/* Problem Category Selection */}
							<div className='mb-4'>
								<h5 className='text-sm font-semibold text-gray-700 mb-2'>Select Category</h5>
								<div className='grid grid-cols-2 md:grid-cols-4 gap-2'>
									{Object.keys(problemCategories).map((category) => (
										<Button
											key={category}
											type='button'
											onClick={() => {
												setSelectedCategory(category);
												setSelectedProblem(null); // Reset problem selection when category changes
											}}
											variant={selectedCategory === category ? "default" : "outline"}
												className={`h-auto py-2 px-3 ${selectedCategory === category ? "bg-orange-600 hover:bg-orange-700 text-white" : ""}`}
											disabled={isSubmitting}>
											{category}
										</Button>
									))}
								</div>
							</div>

							{/* Problem Selection - Shows only if category is selected */}
							{selectedCategory && (
								<div className='mb-4'>
									<h5 className='text-sm font-semibold text-gray-700 mb-2'>Select Specific Problem</h5>
									<div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
										{problemCategories[selectedCategory as keyof typeof problemCategories].map((problem) => (
											<Button key={problem} type='button' onClick={() => setSelectedProblem(problem)} variant={selectedProblem === problem ? "default" : "outline"} className={`justify-start text-left text-xs h-auto py-2 px-3 ${selectedProblem === problem ? "bg-orange-600 hover:bg-orange-700 text-white" : ""}`} disabled={isSubmitting}>
												{problem}
											</Button>
										))}
									</div>
								</div>
							)}

							{/* Selected Problem Display */}
							{selectedProblem && (
								<div className='p-3 bg-orange-50 border border-orange-200 rounded-md mb-4'>
									<p className='text-sm text-gray-700'>
										<span className='font-semibold'>Selected Problem:</span> {selectedProblem}
									</p>
								</div>
							)}

							{/* Additional Description Textarea */}
							<FormLabel className='text-sm'>Additional Details (Optional)</FormLabel>
							<FormControl>
								<Textarea placeholder='Enter any additional details about the problem...' {...field} />
							</FormControl>
							<FormMessage />
						</FormItem>
					)}
				/>
				<ComplaintEvidenceUpload optional images={images} onImagesChange={setImages} video={video} onVideoChange={setVideo} onError={setSubmitError} disabled={isSubmitting} videoProgress={videoProgress} />

				{submitError && <p className='text-red-500 text-sm mt-2'>{submitError}</p>}

				<PendingButton type='submit' className='w-full hover:cursor-pointer bg-orange-600 hover:bg-orange-700 text-white' pending={isSubmitting}>
					{isSubmitting ? "Submitting..." : "Submit Complaint"}
				</PendingButton>
			</form>
		</Form>
	);
}

export default ComplaintForm;
