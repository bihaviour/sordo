export default function Files({ rest }: { rest?: string }) {
	return <p>{`rest=${rest ?? "(none)"}`}</p>;
}
