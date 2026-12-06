export const GET = (): Response => Response.json([]);

export async function POST(req: Request): Promise<Response> {
	return Response.json(await req.json(), { status: 201 });
}
