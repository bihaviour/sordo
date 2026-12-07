export function loader(): never {
	throw new Error("conformance loader exploded");
}

export default function BoomLoader() {
	return <p>unreachable</p>;
}
