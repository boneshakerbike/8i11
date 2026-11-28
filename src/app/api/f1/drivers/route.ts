import { NextRequest, NextResponse } from 'next/server';
import { get_drivers } from '@/lib/f1/cache';
import { fallback_drivers } from '@/lib/f1/fallback_drivers';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const season = parseInt(searchParams.get('season') || String(new Date().getFullYear()), 10);

  let error_message: string | null = null;
  try {
    const drivers = await get_drivers(season);
    if (drivers.length > 0) return NextResponse.json({ season, drivers });
    error_message = 'Driver list empty';
  } catch (error) {
    console.error('F1 drivers error:', error);
    error_message = error instanceof Error ? error.message : 'Failed to fetch drivers';
  }

  // DB and Jolpica both failed: serve the built-in grid so picks can still be made.
  const fallback = fallback_drivers(season);
  if (fallback.length > 0) {
    return NextResponse.json({ season, drivers: fallback, fallback: true, error: error_message });
  }
  return NextResponse.json({ error: error_message }, { status: 500 });
}
