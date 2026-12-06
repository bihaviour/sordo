import type { SordoContext } from "../../../../../../src/middleware/index.ts";

export default function Hotel({ city }: { city: string }) {
	return <h1>City: {city}</h1>;
}

export const __probeCity = (ctx: SordoContext) => ctx.params.city;
