import { NextRequest, NextResponse } from 'next/server';
import { refresh_schedule, reveal_session } from '@/lib/f1/cache';
import { get_roster, get_predictions_for_session } from '@/lib/f1/db';
import { results_url } from '@/lib/f1/jolpica';
import type { SessionType } from '@/lib/f1/types';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { season, round, session_type, player_name, jolpica_data } = body;

    if (!season || !round || !session_type || !player_name) {
      return NextResponse.json(
        { error: 'Missing required fields: season, round, session_type, player_name' },
        { status: 400 }
      );
    }

    const st = session_type as SessionType;

    // Group check: if roster exists, all players must have LOCKED predictions
    const roster = await get_roster(season);
    if (roster.length > 0) {
      const predictions = await get_predictions_for_session(season, round, st);
      const locked_names = new Set(predictions.filter(p => p.is_locked).map(p => p.player_name));
      const missing = roster.filter(p => !locked_names.has(p));
      if (missing.length > 0) {
        return NextResponse.json(
          { error: `Waiting for ${missing.join(', ')} to lock in predictions` },
          { status: 403 }
        );
      }
    }

    let revealed;
    try {
      revealed = await reveal_session(season, round, st, player_name, jolpica_data);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      // Jolpica refuses Vercel's servers. Ask the browser to fetch the
      // results itself (Jolpica allows CORS) and send them back.
      if (!jolpica_data && msg.startsWith('Jolpica API error')) {
        console.error('F1 reveal: Jolpica refused the server, asking browser to fetch:', msg);
        return NextResponse.json(
          { error: msg, fetch_from_browser: results_url(season, round, st) },
          { status: 502 }
        );
      }
      throw error;
    }
    const { results, prediction, score } = revealed;

    if (st === 'race') {
      // Schedule refresh also calls Jolpica; it must not undo a saved reveal.
      try {
        await refresh_schedule(season);
      } catch (error) {
        console.error('F1 reveal: schedule refresh failed:', error);
      }
    }

    return NextResponse.json({
      results: results.results,
      fastest_lap_driver_id: results.fastest_lap_driver_id,
      prediction: prediction ? {
        p1: prediction.p1,
        p2: prediction.p2,
        p3: prediction.p3,
        fastest_lap: prediction.fastest_lap,
      } : null,
      score: score ? {
        perfect_match: score.perfect_match,
        podium_lock: score.podium_lock,
        almost: score.almost,
        fastest_lap: score.fastest_lap,
        total: score.total,
      } : null,
    });
  } catch (error) {
    console.error('F1 reveal error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to reveal results';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
