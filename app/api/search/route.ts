import { NextRequest, NextResponse } from "next/server";
import { searchHumanGeneSuggestions } from "../../../lib/msa";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const query = request.nextUrl.searchParams.get("query") ?? "";
    const limit = Math.min(20, Math.max(1, Number(request.nextUrl.searchParams.get("limit") ?? 12)));
    const suggestions = await searchHumanGeneSuggestions(query, limit);

    return NextResponse.json({ suggestions });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown search error";
    return NextResponse.json({ error: message, suggestions: [] }, { status: 500 });
  }
}
