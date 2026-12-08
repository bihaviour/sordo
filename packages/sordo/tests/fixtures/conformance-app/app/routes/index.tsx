import { Island } from "../../../../../src/render/island.tsx";
import Counter from "../islands/counter.tsx";

export default function Home() {
	return (
		<main>
			<h1>conformance home</h1>
			<Island name="counter">
				<Counter />
			</Island>
		</main>
	);
}
