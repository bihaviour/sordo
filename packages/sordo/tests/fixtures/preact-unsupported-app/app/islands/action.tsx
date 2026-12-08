import { useActionState } from "react";

export default function Action() {
	const [n, bump] = useActionState((prev: number) => prev + 1, 0);
	return (
		<form action={bump}>
			<button type="submit">{n}</button>
		</form>
	);
}
