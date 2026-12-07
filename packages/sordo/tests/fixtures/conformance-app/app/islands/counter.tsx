import * as React from "react";

export default function Counter() {
	const [n, setN] = React.useState(0);
	return (
		<button type="button" onClick={() => setN(n + 1)}>
			count: {n}
		</button>
	);
}
