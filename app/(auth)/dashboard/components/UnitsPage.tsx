import React from "react";
import UnitsClient from "./UnitsClient";
import { getCustomUnits } from "./inventory-unit-actions";

/** Units of measure page shared by the admin and inventory-manager dashboards. */
export default async function UnitsPage() {
	const units = await getCustomUnits();
	return <UnitsClient units={units} />;
}
