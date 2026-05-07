import { NextRequest, NextResponse } from "next/server";
import { fetchSpeciesCatalog } from "../../../lib/msa";

export const runtime = "nodejs";
export const maxDuration = 300;
export const revalidate = 86_400;

export async function GET(request: NextRequest) {
  try {
    const division = request.nextUrl.searchParams.get("division") ?? "all";
    const catalog = await fetchSpeciesCatalog(division);
    return NextResponse.json(catalog);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
