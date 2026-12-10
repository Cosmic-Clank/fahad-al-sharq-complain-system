import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	experimental: {
		serverActions: {
			bodySizeLimit: "5mb",
			// hosts, not URLs. Next compares against the Origin header's host
			allowedOrigins: ["fahadalsharq.com", "www.fahadalsharq.com", "localhost:3000"],
		},
	},
	eslint: {
		ignoreDuringBuilds: true, // Ignore ESLint errors during build
	},
	allowedDevOrigins: ["fahadalsharq.com"],
	// The HR manager's home is the employee list. Redirected here rather than only in
	// hr_manager/page.tsx: that page sits under a loading.tsx, and a redirect thrown
	// while a page streams becomes a client-side redirect after the loading screen.
	async redirects() {
		return [{ source: "/dashboard/hr_manager", destination: "/dashboard/hr_manager/employees", permanent: false }];
	},
	images: {
		// Serve pictures as they are (straight from Supabase / public/), not through Vercel's image
		// optimizer: the Hobby plan's monthly optimization allowance ran out on 2026-12-10 and every
		// <Image> then failed with 402 OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED (broken pictures).
		unoptimized: true,
		remotePatterns: [
			{
				protocol: "https",
				hostname: "koxptzqfmeasndsaecyo.supabase.co",
				pathname: "/storage/v1/object/public/**",
			},
		],
	},
	/* config options here */
};

export default nextConfig;
